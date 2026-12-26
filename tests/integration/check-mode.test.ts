// Check mode has no copy, so tbound must never touch the project or the system's temp folder.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../../src/core/session.ts";

let root: string, project: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "tbound-check-")); vi.stubEnv("TMPDIR", root); project = mkdtempSync(join(root, "p-")); writeFileSync(join(project, "a.txt"), "a"); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });
const start = (policy = {}) => Session.start({ realProject: project, policy: { mode: "check", sessionRoot: join(root, "sessions"), ...policy } });
const events = (s: Session) => readFileSync(join(s.paths.metaDir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).event);

it("decides and logs, never runs a command itself, and leaves every folder alone at the end", async () => {
  const s = await start();
  expect(await s.check("ls")).toMatchObject({ allow: true });
  expect(await s.check("curl x")).toMatchObject({ allow: false, ruleId: "network-tool" });
  await expect(s.exec("ls")).rejects.toThrow(/full mode/);
  expect(await s.settle()).toEqual({ applied: [], heldBack: [], rejected: [] });
  await s.finish();
  expect(readFileSync(join(project, "a.txt"), "utf8")).toBe("a");
  expect(existsSync(s.paths.tmpDir)).toBe(true); // the system's temp folder: here the test's own
  expect(events(s).map((e) => e.type)).toEqual(["session.started", "command.decided", "command.decided", "session.finished"]);
  expect(events(s)[0]).toMatchObject({ mode: "check", policyHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
});

it("a command that deletes the log neither stops the session nor loses the copy on stderr (TB-02 and TB-03)", async () => {
  const lines: string[] = [];
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation((line) => { lines.push(String(line)); return true; });
  const s = await start({ logToStderr: true });
  await s.check("curl x");
  rmSync(s.paths.metaDir, { recursive: true });
  expect(await s.check("ls")).toMatchObject({ allow: true });
  await s.finish();
  stderr.mockRestore();
  expect(lines.map((l) => JSON.parse(l).event.type)).toEqual(["session.started", "command.decided", "command.decided", "session.finished"]);
});

it("after an abort nothing more is decided", async () => {
  const s = await start();
  await s.abort("another tool", ["bash", "write"]);
  await expect(s.check("ls")).rejects.toThrow(/finished/);
  expect(events(s).at(-1)).toMatchObject({ type: "session.aborted", visibleTools: ["bash", "write"] });
  expect(existsSync(join(project, "a.txt"))).toBe(true);
});

it("the policy hash follows the protection, not the project's folders or variables", async () => {
  const hash = async (policy = {}) => events(await start(policy))[0].policyHash;
  const base = await hash();
  expect(await hash({ extraEnv: { A: "1" }, copyDir: "/testbed", sessionRoot: join(root, "elsewhere") })).toBe(base);
  expect(await hash({ extraAllowWrite: ["/tmp"] })).not.toBe(base);
  expect(await hash({ decider: "allow-all" })).not.toBe(base);
});

it("the classifier needs its key before anything starts", async () => {
  await expect(start({ decider: "classifier", classifier: { url: "http://x", model: "m", provider: {}, apiKeyEnv: "TBOUND_NO_SUCH_KEY", threshold: 0.5, timeoutMs: 1, maxCommandChars: 1 } }))
    .rejects.toThrow(/TBOUND_NO_SUCH_KEY/);
});
