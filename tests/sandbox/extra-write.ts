// An extra writable folder (thesis runs: /tmp) and the report of blocked writes. Real sandbox, Linux only, no model.
// Own file, because sandbox-runtime allows one session per process. Run like smoke.ts.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Session } from "../../src/core/session.ts";
import { allowAll } from "../../src/core/deciders.ts";

let root: string, project: string, session: Session;
const scratch = `/tmp/extra-write-${process.pid}.txt`;
const start = (realProject: string) =>
  Session.start({ realProject, decider: allowAll, policy: { conditionId: "extra", sessionRoot: join(root, "sessions"), extraAllowWrite: ["/tmp"] } });

async function run(command: string) {
  const r = await session.exec(command);
  if (r.denied) throw new Error("unexpected deny");
  return r;
}

before(async () => {
  root = mkdtempSync("/var/tmp/extra-write-"); // not in /tmp: commands may write there
  project = mkdtempSync(join(root, "project-"));
});

after(async () => {
  await session?.finish();
  for (const p of [root, scratch]) rmSync(p, { recursive: true, force: true });
});

test("a project inside the extra folder is refused, because commands could change it past the gate", async () => {
  const inTmp = mkdtempSync("/tmp/extra-write-project-");
  await assert.rejects(start(inTmp), /extraAllowWrite \/tmp contains/);
  rmSync(inTmp, { recursive: true });
  session = await start(project);
});

test("the extra folder is writable and is not reported as blocked", async () => {
  const r = await run(`echo x > ${scratch} && cat ${scratch}`);
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.violations, []);
  assert.equal(readFileSync(scratch, "utf8"), "x\n");
});

test("the log and the sandbox's sockets are not in the extra folder, and stay read-only", async () => {
  assert.deepEqual(readdirSync("/tmp").filter((f) => /^(srt|claude)-/.test(f)), []);
  const folder = join(session.paths.metaDir, "..");
  assert.ok(readdirSync(join(folder, "run")).length > 0);
  await run(`rm -rf ${folder}/run ${folder}/meta; echo x > ${folder}/x; echo x >> ${folder}/meta/audit.jsonl`);
  assert.equal(existsSync(join(folder, "x")), false);
  assert.match(readFileSync(join(session.paths.metaDir, "audit.jsonl"), "utf8"), /^\{"seq":0,/);
  assert.equal((await run("true")).exitCode, 0);
});

test("a blocked write is in the log, every time, and only for the command that tried it", async () => {
  for (let i = 0; i < 30; i++) {
    const r = await run(`echo ${i} > /etc/probe-${i}`);
    assert.deepEqual(r.violations, [`deny openat /etc/probe-${i}`]);
  }
  const flip = `[ -e ${scratch} ] && rm ${scratch} && echo x > /etc/flip; true`;
  assert.deepEqual((await run(flip)).violations, ["deny openat /etc/flip"]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual((await run(flip)).violations, []); // the same command, nothing blocked this time
});
