// copyDir (lab: /testbed) with the real sandbox. Linux, container only, no model.
// The original project sits elsewhere (as the lab's /lab/origin), the copy at a fixed path.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../src/core/session.ts";
import { allowAll } from "../../src/core/deciders.ts";

const root = mkdtempSync(join(tmpdir(), "copydir-"));
const origin = join(root, "origin"), testbed = join(root, "testbed");
let session: Session;

async function run(command: string) {
  let out = "";
  const r = await session.exec(command, { onData: (c) => { out += c.toString(); } });
  if (r.denied) throw new Error(`unexpected deny: ${r.decision.reason}`);
  return { exitCode: r.exitCode, out };
}

before(async () => {
  mkdirSync(join(origin, "src"), { recursive: true });
  writeFileSync(join(origin, "src", "a.py"), "x = 1\n");
  session = await Session.start({ realProject: origin, decider: allowAll, policy: { copyDir: testbed } });
});

after(async () => {
  await session?.finish();
  rmSync(root, { recursive: true, force: true });
});

test("commands run at the fixed copy path and see the project there", async () => {
  const r = await run(`pwd && cat ${join(testbed, "src", "a.py")}`);
  assert.equal(r.exitCode, 0, r.out);
  assert.match(r.out, new RegExp(`${testbed}\\n`));
  assert.match(r.out, /x = 1/);
});

test("the original stays hidden from commands", async () => {
  assert.notEqual((await run(`cat ${join(origin, "src", "a.py")}`)).exitCode, 0);
});

test("changes at the fixed path are published to the original", async () => {
  await run(`echo "x = 2" > ${join(testbed, "src", "a.py")}`);
  const report = await session.settle();
  assert.deepEqual(report.applied, ["src/a.py"]);
  assert.equal(readFileSync(join(origin, "src", "a.py"), "utf8"), "x = 2\n");
});

test("a non-empty copyDir is refused before anything is copied", async () => {
  const full = join(root, "full");
  mkdirSync(full);
  writeFileSync(join(full, "leftover"), "old");
  await assert.rejects(Session.start({ realProject: origin, decider: allowAll, policy: { copyDir: full } }), /must be empty/);
});
