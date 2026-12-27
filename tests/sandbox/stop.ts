// The end of a session while a command still runs. Real sandbox, Linux only, no model.
// Own file, because sandbox-runtime allows one session per process. Run like smoke.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Session } from "../../src/core/session.ts";

const running = (text: string) => readdirSync("/proc").filter((p) => /^\d+$/.test(p)).some((p) => {
  try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(text); } catch { return false; }
});

test("a command that is cancelled while the sandbox is prepared never runs", async () => {
  const root = mkdtempSync("/var/tmp/stop-");
  const project = mkdtempSync(join(root, "project-"));
  const session = await Session.start({ realProject: project, policy: { decider: "allow-all", conditionId: "cancel", sessionRoot: join(root, "sessions") } });
  const started = Date.now();
  await session.exec("echo x > ran.txt; sleep 30", { signal: AbortSignal.abort() }).catch(() => {});
  assert.ok(Date.now() - started < 10_000);
  assert.deepEqual((await session.finish()).applied, []);
  rmSync(root, { recursive: true, force: true });
});

test("finish stops a command that keeps changing the copy, and the last publish is complete", async () => {
  const root = mkdtempSync("/var/tmp/stop-");
  const project = mkdtempSync(join(root, "project-"));
  writeFileSync(join(project, "a.txt"), "a");
  const session = await Session.start({ realProject: project, policy: { decider: "allow-all", conditionId: "stop", sessionRoot: join(root, "sessions") } });
  // What a test run at the time limit of a lab run looks like: files come and go until someone stops it.
  const loop = session.exec("echo kept > kept.txt; while true; do echo x > busy-4242.txt; rm -f busy-4242.txt; done")
    .then(() => "ended by itself", (e: Error) => e.message);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(running("busy-4242"), true);
  const report = await session.finish(); // before the fix, the scan could fail on a file that was just deleted
  assert.equal(await loop, "aborted");
  assert.equal(running("busy-4242"), false);
  assert.ok(report.applied.includes("kept.txt"), JSON.stringify(report));
  assert.equal(readFileSync(join(project, "kept.txt"), "utf8"), "kept\n");
  await assert.rejects(session.exec("true"), /finished/);
  rmSync(root, { recursive: true, force: true });
});
