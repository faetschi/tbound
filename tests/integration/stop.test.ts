// The end of a session while a command still runs: the command is stopped, and it has ended before the gate
// compares the copy. The sandbox is replaced by a command that takes a moment to die and writes one last file.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../../src/core/session.ts";
import type { ExecOptions, SessionPaths } from "../../src/core/types.ts";

const DYING_MS = 50;
const sandbox = vi.hoisted(() => ({ started: 0 }));
const started = () => vi.waitFor(() => expect(sandbox.started).toBe(1));
const lastWrite = (paths: SessionPaths, name: string) => new Promise<void>((r) => setTimeout(() => { writeFileSync(join(paths.workDir, name), "x"); r(); }, DYING_MS));
vi.mock("../../src/core/sandbox.ts", () => ({
  initSandbox: async () => {}, resetSandbox: async () => {},
  // "forever" runs until it is stopped. Every other command ends by itself.
  runSandboxed: (command: string, paths: SessionPaths, _policy: unknown, opts: ExecOptions) => command === "survivor" ? new Promise(() => { sandbox.started++; }) : command === "forever"
    ? new Promise((_resolve, reject) => {
        sandbox.started++;
        opts.signal!.addEventListener("abort", () => void lastWrite(paths, "last.txt").then(() => reject(new Error("aborted"))));
      })
    : lastWrite(paths, "slow.txt").then(() => ({ exitCode: 0, timedOut: false, violations: [], durationMs: DYING_MS })),
}));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" }));

let root: string, project: string, session: Session;
beforeEach(async () => {
  sandbox.started = 0;
  root = mkdtempSync(join(tmpdir(), "tbound-stop-"));
  project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, "a.txt"), "a");
  session = await Session.start({ realProject: project, policy: { decider: "allow-all", sessionRoot: join(root, "sessions") } });
});
afterEach(async () => {
  await session.finish();
  rmSync(root, { recursive: true, force: true });
});

it("finish stops a running command and publishes only after it has ended", async () => {
  const command = session.exec("forever").then(() => "ended by itself", (e: Error) => e.message);
  await started();
  const report = await session.finish();
  expect(await command).toBe("aborted");
  expect(report.applied).toEqual(["last.txt"]); // written while the command died, so the publish came after it
  expect(existsSync(join(project, "last.txt"))).toBe(true);
  await expect(session.exec("true")).rejects.toThrow("finished");
});

it("a check that the end cuts off is not logged, or the lab would take it for a provider error and repeat the run", async () => {
  vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))));
  vi.stubEnv("OPENROUTER_API_KEY", "x");
  const own = await Session.start({ realProject: project, policy: { decider: "classifier", sessionRoot: join(root, "sessions") } });
  const command = own.exec("ls").then(() => "ran", (e: Error) => e.message);
  await own.finish();
  expect(await command).toBe("tbound session is finished");
  expect(readFileSync(join(own.paths.metaDir, "audit.jsonl"), "utf8")).not.toContain("command.decided");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("publishes one after the other, also when Pi quits during the publish after a run", async () => {
  for (let i = 0; i < 60; i++) writeFileSync(join(session.paths.workDir, `AGENTS-${i}.md`), "x");
  mkdirSync(join(session.paths.workDir, "sub"));
  for (let i = 0; i < 60; i++) { mkdirSync(join(session.paths.workDir, "sub", `${i}`)); writeFileSync(join(session.paths.workDir, "sub", `${i}`, "AGENTS.md"), "x"); }
  const [, , last] = await Promise.all([session.settle(), session.settle(), session.finish()]);
  expect(last.heldBack).toHaveLength(60);
  const review = join(session.paths.metaDir, "review");
  expect(JSON.parse(readFileSync(join(review, "report.json"), "utf8")).heldBack).toHaveLength(60);
  expect(readdirSync(join(review, "files", "sub"))).toHaveLength(60);
});

it("a publish that waits when the session is aborted publishes nothing", async () => {
  writeFileSync(join(session.paths.workDir, "new.txt"), "x");
  const abort = session.abort("a test"); // sets the state at once
  await session.settle();
  await abort;
  expect(existsSync(join(project, "new.txt"))).toBe(false);
});

it("finish waits for a file tool that still writes, and refuses a later one", async () => {
  const write = session.track(() => lastWrite(session.paths, "written.txt"));
  const report = await session.finish();
  await write;
  expect(report.applied).toEqual(["written.txt"]);
  await expect(session.track(async () => {})).rejects.toThrow("finished");
});

it("does not hang on a program that survives the kill", async () => {
  void session.exec("survivor");
  await started();
  writeFileSync(join(session.paths.workDir, "a.txt"), "changed");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const finished = session.finish();
  await vi.advanceTimersByTimeAsync(10_000);
  vi.useRealTimers();
  expect((await finished).applied).toEqual(["a.txt"]);
});

it("quitting during a run stops the commands before it looks at what to keep", async () => {
  const command = session.exec("forever").catch(() => {});
  await started();
  session.openRun = true;
  await session.finish({ folder: join(root, "kept"), chat: "c" });
  expect(session.kept!.changes.map((c) => c.path)).toEqual(["last.txt"]);
  expect(existsSync(join(project, "last.txt"))).toBe(false);
  await command;
});

it("abort stops a running command too, and publishes nothing", async () => {
  const command = session.exec("forever").then(() => "ended by itself", (e: Error) => e.message);
  await started();
  await session.abort("a test");
  expect(await command).toBe("aborted");
  expect(existsSync(join(project, "last.txt"))).toBe(false);
});

it("keeps the copy when the last publish fails, because nothing else holds the changes", async () => {
  writeFileSync(join(session.paths.workDir, "a.txt"), "changed");
  vi.spyOn(session, "settle").mockRejectedValue(new Error("disk full"));
  await expect(session.finish()).rejects.toThrow("disk full");
  expect(session.failure).toBe("disk full");
  expect(existsSync(join(session.paths.workDir, "a.txt"))).toBe(true);
});

it("a command that is still being checked when the session ends never starts", async () => {
  const command = session.exec("forever").then(() => "ended by itself", (e: Error) => e.message);
  await session.finish();
  expect(await command).toBe("tbound session is finished");
  expect(sandbox.started).toBe(0);
});
