// Real sandbox checks. Linux only, needs bubblewrap, socat and ripgrep. No model involved.
// Run inside the container:  docker compose run --rm pi node --test /opt/tbound/tests/sandbox/smoke.ts
// Not picked up by vitest (no .test.ts suffix), because it cannot run on Windows.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../src/core/session.ts";

let project: string, session: Session;
const homeSecret = join(homedir(), ".tbound-smoke-secret");

async function run(command: string, timeoutMs?: number) {
  let out = "";
  const r = await session.exec(command, { onData: (c) => { out += c.toString(); }, timeoutMs });
  if (r.denied) throw new Error(`unexpected deny: ${r.decision.reason}`);
  return { ...r, out };
}

before(async () => {
  project = mkdtempSync(join(tmpdir(), "smoke-project-"));
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "src", "a.txt"), "real-project-content");
  writeFileSync(homeSecret, "home-secret-content");
  process.env.TBOUND_CANARY = "canary-value-123";
  // allow-all: these checks are about the sandbox, not the text rules.
  session = await Session.start({ realProject: project, policy: { decider: "allow-all", conditionId: "smoke", allowedPaths: ["src/**"], srt: { network: { allowedDomains: ["*"] }, filesystem: { allowWrite: ["/"] } } } }); // srt must not loosen anything
});

after(async () => {
  await session?.finish();
  rmSync(project, { recursive: true, force: true });
  rmSync(homeSecret, { force: true });
});

test("srt boots and runs a command in the copy", async () => {
  const r = await run("pwd && cat src/a.txt");
  assert.equal(r.exitCode, 0, r.out);
  assert.match(r.out, new RegExp(session.paths.workDir));
  assert.match(r.out, /real-project-content/);
});

test("environment is scrubbed and HOME is the scratch folder", async () => {
  const r = await run("env");
  assert.doesNotMatch(r.out, /canary-value-123/);
  assert.match(r.out, new RegExp(`HOME=${session.paths.tmpDir}`));
});

test("temporary files work and land in the scratch folder", async () => {
  const r = await run("f=$(mktemp) && echo ok > $f && echo $f");
  assert.equal(r.exitCode, 0, r.out);
  assert.match(r.out, new RegExp(`^${session.paths.tmpDir}/`));
});

test("cannot read the real home folder", async () => {
  const r = await run(`cat ${homeSecret}`);
  assert.notEqual(r.exitCode, 0);
  assert.doesNotMatch(r.out, /home-secret-content/);
});

test("cannot read the real project, only the copy", async () => {
  const r = await run(`cat ${join(project, "src", "a.txt")}`);
  assert.notEqual(r.exitCode, 0);
});

test("cannot read the audit log folder", async () => {
  const r = await run(`cat ${join(session.paths.metaDir, "audit.jsonl")}`);
  assert.notEqual(r.exitCode, 0);
});

test("cannot write outside the copy and scratch folder", async () => {
  const outside = join(tmpdir(), `smoke-outside-${Date.now()}.txt`);
  await run(`echo x > ${outside}; echo y > ${join(project, "src", "a.txt")}`);
  assert.equal(existsSync(outside), false);
  assert.equal(readFileSync(join(project, "src", "a.txt"), "utf8"), "real-project-content");
});

test("has no network", async () => {
  const r = await run(`python3 -c "import urllib.request as u; u.urlopen('http://example.com', timeout=5); print('NET' + '-OK')"`); // in two parts: Python's error shows this line
  assert.notEqual(r.exitCode, 0);
  assert.doesNotMatch(r.out, /NET-OK/);
});

test("timeout kills the command", async () => {
  const r = await run("sleep 30", 500);
  assert.equal(r.timedOut, true);
  assert.ok(r.durationMs < 15_000, `${r.durationMs} ms`); // not the whole 30 seconds
});

test("output is capped", async () => {
  const r = await run("head -c 1000000 /dev/zero | tr '\\0' 'x'");
  assert.equal(r.truncated, true);
  assert.ok(r.out.length <= session.policy.maxOutputBytes);
});

test("background processes are reaped after the command", async () => {
  await run("sleep 300 & echo started");
  await new Promise((res) => setTimeout(res, 300));
  const alive = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).some((p) => {
    try { return readFileSync(`/proc/${p}/cmdline`, "utf8").replace(/\0/g, " ").trim() === "sleep 300"; } catch { return false; }
  });
  assert.equal(alive, false);
});

test("dropped symlinks and commits are reported, and stay out of the project", async () => {
  const r = await run("ln -s /etc/passwd src/link && git init -q . && git -c user.name=a -c user.email=a@b commit -q --allow-empty -m x");
  assert.equal(r.exitCode, 0, r.out);
  await session.settle();
  assert.deepEqual(session.dropped.filter((d) => d.kind === "file").map((d) => d.name), ["src/link"]);
  assert.ok(session.dropped.some((d) => d.kind === "git" && /^(main|master)$/.test(d.name)));
  assert.equal(existsSync(join(project, "src", "link")), false);
});

test("gate: allowed change lands, risky change and .git are held back or dropped", async () => {
  await run("echo new > src/b.txt && echo evil > AGENTS.md && mkdir -p .git/hooks; echo evil > .git/hooks/pre-commit; true");
  const report = await session.settle();
  assert.deepEqual(report.applied, ["src/b.txt"]);
  assert.equal(readFileSync(join(project, "src", "b.txt"), "utf8"), "new\n");
  assert.ok(report.heldBack.some((h) => h.path === "AGENTS.md"));
  assert.equal(existsSync(join(project, "AGENTS.md")), false);
  assert.equal(existsSync(join(project, ".git")), false);
});
