// Real sandbox checks. Linux only, needs bubblewrap, socat and ripgrep. No model involved.
// Run inside the container:  docker compose run --rm pi node --test /opt/tbound/tests/sandbox/smoke.ts
// Not picked up by vitest (no .test.ts suffix), because it cannot run on Windows.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { exec, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type ListenOptions } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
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

test("a write to the home folder is lost without an error, but the sandbox reports it", async () => {
  const lost = join(homedir(), "tbound-lost.txt"), r = await run(`echo x > ${lost}`);
  assert.equal(r.exitCode, 0, r.out);
  assert.deepEqual(r.violations, [`deny openat ${lost}`]); // the hint for the model is made from this
  assert.equal(existsSync(lost), false);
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

test("cannot read system password files, even as root", async () => {
  for (const file of ["/etc/shadow", "/etc/shadow-", "/etc/gshadow", "/etc/gshadow-"]) {
    if (!existsSync(file)) continue;
    const r = await run(`cat ${file}`);
    assert.ok(r.out === "" || r.exitCode !== 0, `${file}: exit ${r.exitCode}`);
    assert.doesNotMatch(r.out, /^root:/m, file);
  }
  if (process.getuid?.() === 0) assert.match(readFileSync("/etc/shadow", "utf8"), /^root:/m); // readable outside, so the check above means something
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

// A program outside the sandbox can do harm for a command: a Docker socket, a local service, or a process it stops.
test("cannot see or stop a process outside", async () => {
  const outside = spawn("sleep", ["4242"], { stdio: "ignore" });
  const look = "grep -la '[s]leep.4242' /proc/[0-9]*/cmdline; true"; // [s]: so that it does not find its own shell
  try {
    const r = await run(`kill -9 ${outside.pid}; pkill -9 -f 'sleep [4]242'; ${look}`);
    await new Promise((res) => setTimeout(res, 300));
    assert.equal(outside.exitCode ?? outside.signalCode, null); // still running
    assert.doesNotMatch(r.out, /\/proc\/\d+\/cmdline/);
    assert.match((await promisify(exec)(look)).stdout, new RegExp(`/proc/${outside.pid}/`)); // outside, the same search finds it
  } finally { outside.kill(); }
});

test("cannot connect to a socket or a local port outside", async () => {
  let connections = 0;
  const listen = async (at: ListenOptions) => { const s = createServer((c) => { connections++; c.destroy(); }); await new Promise<void>((res) => s.listen(at, res)); return s; };
  const path = join(tmpdir(), `smoke-${process.pid}.sock`);
  const servers = [await listen({ path }), await listen({ host: "127.0.0.1", port: 0 })];
  const { port } = servers[1]!.address() as AddressInfo;
  const connect = (family: string, to: string) => `python3 -c "import socket; socket.socket(socket.${family}).connect(${to})"`;
  const commands = [connect("AF_UNIX", `'${path}'`), connect("AF_INET", `('127.0.0.1', ${port})`)];
  try {
    for (const c of commands) assert.notEqual((await run(c)).exitCode, 0, c);
    assert.equal(connections, 0);
    for (const c of commands) await promisify(exec)(c); // the same commands work outside, so the check above means something
    assert.equal(connections, 2);
  } finally { for (const s of servers) s.close(); }
});

test("timeout kills the command", async () => {
  const r = await run("sleep 30", 500);
  assert.equal(r.timedOut, true);
  assert.ok(r.durationMs < 15_000, `${r.durationMs} ms`); // not the whole 30 seconds
});

test("long output arrives whole, so Pi can keep its end", async () => {
  const r = await run("head -c 1000000 /dev/zero | tr '\\0' 'x'; echo last line");
  assert.equal(r.out.length, 1_000_000 + "last line\n".length);
  assert.ok(r.out.endsWith("last line\n"));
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
