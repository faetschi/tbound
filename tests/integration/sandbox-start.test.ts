// When a session must not start, and what happens when the sandbox breaks later. What the sandbox itself allows: tests/sandbox.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startHint } from "../../src/core/sandbox.ts";
import { Session } from "../../src/core/session.ts";

const wrapped = vi.hoisted(() => ({ command: "", home: "" }));
vi.mock("@anthropic-ai/sandbox-runtime", () => ({ SandboxManager: {
  isSupportedPlatform: () => true, initialize: async () => {}, reset: async () => {}, wrapWithSandbox: async () => { if (!wrapped.command) throw new Error("no socket"); return wrapped.command; },
  getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
} }));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => wrapped.home }));

let root: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "tbound-start-"))); mkdirSync(join(root, "project")); wrapped.home = "/no-such-home"; });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const start = (policy = {}) => Session.start({ realProject: join(root, "project"), policy: { sessionRoot: join(root, "sessions"), ...policy } });

it.skipIf(process.platform === "win32")("refuses to start, says why, and copies nothing", async () => {
  writeFileSync(join(root, "project", "a.txt"), "a");
  wrapped.command = "echo \"bwrap: Creating new namespace failed, in the copy: $(ls)\" >&2; exit 1"; // runs in the copy's folder
  await expect(start()).rejects.toThrow(/^the sandbox does not work on this system: bwrap: Creating new namespace failed, in the copy:$/);
  expect(readdirSync(join(root, "sessions", readdirSync(join(root, "sessions"))[0]!))).not.toContain("work");
});

it.skipIf(process.platform === "win32")("starts when a command runs, and never runs one without the sandbox when that breaks later", async () => {
  wrapped.command = "true";
  const s = await start();
  wrapped.command = "";
  expect(await s.exec("touch made")).toMatchObject({ exitCode: -1, violations: ["sandbox-error: no socket"] });
  expect(existsSync(join(s.paths.workDir, "made"))).toBe(false);
  await s.finish();
});

it.skipIf(process.platform === "win32").each([
  ["the user stops it", "(sleep 1; touch late) & echo up; wait"], ["its time is up", "(sleep 1; touch late) & wait"], ["it ends", "(sleep 1; touch late) >/dev/null 2>&1 &"],
])("nothing a command started lives on after %s", async (how, command) => {
  wrapped.command = "true";
  const s = await start(), stop = new AbortController();
  wrapped.command = command;
  const ran = s.exec("x", { signal: stop.signal, timeoutMs: how === "its time is up" ? 200 : undefined, onData: () => stop.abort() });
  if (how === "the user stops it") await expect(ran).rejects.toThrow("aborted");
  else expect(await ran).toMatchObject({ timedOut: how === "its time is up" });
  await new Promise((r) => setTimeout(r, 1200));
  expect(existsSync(join(s.paths.workDir, "late"))).toBe(false);
  await s.finish();
});

it("refuses folders that would hide the copy, copy it into itself, or put it over the project", async () => {
  await expect(start({ sessionRoot: join(root, "project", "s") })).rejects.toThrow(/is inside the project/);
  await expect(start({ copyDir: root })).rejects.toThrow(/contains the project/);
  wrapped.home = root;
  await expect(start()).rejects.toThrow(/is inside \$HOME/);
  wrapped.home = join(root, "project");
  await expect(start()).rejects.toThrow(/not in \$HOME/);
  expect(existsSync(join(root, "sessions"))).toBe(false);
});

it("points to the README when Ubuntu blocks the sandbox, and only then", () => {
  expect(startHint("bwrap: setting up uid map: Permission denied", "1\n")).toContain("github.com/faetschi/tbound#ubuntu-2404-or-newer");
  expect(startHint("bwrap: setting up uid map: Permission denied", "0\n")).toBe("");
  expect(startHint("bwrap: Can't find source path", "1\n")).toBe("");
});

it.skipIf(process.platform === "win32").each([["my app", "my-app"], ["项目", "project"], ["-rf", "rf"], [".config", "config"], ["a[b]*", "a-b"]])("the copy of the project %s is in a folder called %s", async (name, folder) => {
  wrapped.command = "true";
  mkdirSync(join(root, name));
  const s = await Session.start({ realProject: join(root, name), policy: { sessionRoot: join(root, "sessions") } });
  expect(s.paths.workDir.endsWith(join("work", folder))).toBe(true);
  await s.finish();
});
