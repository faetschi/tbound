// The end of a session while a command still runs: the command is stopped, and it has ended before the gate
// compares the copy. The sandbox is replaced by a command that takes a moment to die and writes one last file.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  runSandboxed: (command: string, paths: SessionPaths, _policy: unknown, opts: ExecOptions) => command === "forever"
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

it("settle waits for a command that still runs, and does not stop it", async () => {
  const command = session.exec("slow");
  const report = await session.settle();
  expect(report.applied).toEqual(["slow.txt"]);
  expect(await command).toMatchObject({ denied: false, exitCode: 0 });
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
