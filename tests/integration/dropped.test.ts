// The user sees which changes never reach the project: symlinks, special files, and the agent's git commits.
// The real extension with a fake Pi. The sandbox is replaced, so this runs on any OS; the test plays the agent.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gitRefs } from "../../src/core/copy.ts";
import tbound from "../../src/pi/extension.ts";
import { droppedLines } from "../../src/pi/ui.ts";

vi.mock("../../src/core/sandbox.ts", () => ({ initSandbox: async () => {}, resetSandbox: async () => {}, runSandboxed: async () => { throw new Error("not used"); } }));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" })); // on Windows the temp folder is inside the home folder

const cwd = process.cwd();
let root: string, project: string;
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
const commit = (dir: string, message: string) => git(dir, "commit", "-q", "--allow-empty", "-m", message);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tbound-seen-"));
  project = join(root, "project");
  mkdirSync(project);
  git(project, "init", "-q", "-b", "main");
  writeFileSync(join(project, "a.txt"), "a");
  git(project, "add", ".");
  commit(project, "first");
});
afterEach(() => { process.chdir(cwd); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

async function startPi() {
  const config = join(root, "config.json"), sessions = join(root, "sessions");
  writeFileSync(config, JSON.stringify({ autoStart: true, sessionRoot: sessions, allowedPaths: ["**"], publish: "each-run" }));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  vi.stubEnv("TBOUND_CONFIG", config);
  process.chdir(project);
  const cards: string[] = [], notes: string[] = [], on = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  let command: (args: string, ctx: unknown) => Promise<void>;
  const own = fileURLToPath(new URL("../../src/pi/extension.ts", import.meta.url));
  const pi = {
    appendEntry: (_type: string, { text }: { text: string }) => cards.push(text), on: (name: string, f: never) => on.set(name, f),
    registerCommand: (_name: string, c: { handler: typeof command }) => { command = c.handler; }, getFlag: () => undefined,
    registerFlag() {}, registerEntryRenderer() {}, registerTool() {}, setActiveTools() {}, getActiveTools: () => [],
    getAllTools: () => [{ name: "bash", sourceInfo: { path: own } }],
  };
  tbound(pi as never);
  const ctx = { hasUI: false, ui: { notify: (text: string) => notes.push(text) }, sessionManager: { getEntries: () => [], getBranch: () => [], getSessionId: () => "chat", getSessionFile: () => undefined }, isIdle: () => true, abort() {} };
  await on.get("session_start")!({}, ctx);
  expect(cards.splice(0)[0]).toMatch(/^on\./);
  return {
    copy: join(sessions, readdirSync(sessions)[0]!, "work", "project"),
    settle: async () => { await on.get("agent_settled")!({}, ctx); return cards.splice(0); },
    status: async () => { await command("", ctx); return notes.splice(0)[0]!; },
    off: async () => { await command("off", ctx); return cards.splice(0)[0]!; },
  };
}

it("shows a commit once per change, in the status and when turned off, and keeps it out of the project", async () => {
  const before = git(project, "rev-parse", "HEAD"), pi = await startPi();
  expect(await pi.settle()).toEqual([]);
  expect(await pi.status()).not.toContain("dropped");
  commit(pi.copy, "by the agent");
  expect(await pi.settle()).toEqual([expect.stringContaining("dropped git changes: main.")]);
  expect(await pi.settle()).toEqual([]);
  commit(pi.copy, "again");
  expect(await pi.settle()).toEqual([expect.stringContaining("dropped git changes: main.")]);
  expect(await pi.status()).toContain("dropped git changes: main.");
  expect(await pi.off()).toContain("dropped git changes: main.");
  expect(git(project, "rev-parse", "HEAD")).toBe(before);
});

it.skipIf(process.platform === "win32")("shows a dropped symlink once, next to the published files", async () => {
  const pi = await startPi();
  symlinkSync("/etc/passwd", join(pi.copy, "link"));
  writeFileSync(join(pi.copy, "b.txt"), "b");
  expect(await pi.settle()).toEqual(["published to your project: b.txt", expect.stringContaining("dropped, not in your project: link.")]);
  expect(await pi.settle()).toEqual([]);
  expect(await pi.status()).toContain("dropped, not in your project: link.");
  expect(await pi.off()).toContain("dropped, not in your project: link.");
  expect(readdirSync(project).sort()).toEqual([".git", "a.txt", "b.txt"]);
});

it("a .git that the agent replaced does not stop the publish", async () => {
  const pi = await startPi();
  writeFileSync(join(pi.copy, "b.txt"), "b");
  rmSync(join(pi.copy, ".git"), { recursive: true });
  writeFileSync(join(pi.copy, ".git"), "gitdir: /elsewhere");
  expect(await pi.settle()).toEqual(["published to your project: b.txt", expect.stringContaining("dropped git changes: HEAD, main.")]);
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a .git that cannot be read does not stop the publish, and the card says so", async () => {
  const pi = await startPi();
  writeFileSync(join(pi.copy, "b.txt"), "b");
  chmodSync(join(pi.copy, ".git", "HEAD"), 0);
  expect(await pi.settle()).toEqual(["published to your project: b.txt", expect.stringContaining("dropped git changes: unknown, .git could not be read.")]);
});

it("git's own housekeeping is not a change, but a branch, a tag and a reset are", async () => {
  commit(project, "second");
  const start = await gitRefs(project);
  git(project, "gc", "-q");
  expect(readdirSync(join(project, ".git/refs/heads"))).toEqual([]); // now only in packed-refs
  expect(await gitRefs(project)).toEqual(start);
  git(project, "branch", "x/y");
  git(project, "tag", "v1");
  git(project, "reset", "-q", "--hard", "HEAD~1");
  const now = await gitRefs(project);
  expect(Object.keys(now).filter((ref) => now[ref] !== start[ref]).sort()).toEqual(["refs/heads/main", "refs/heads/x/y", "refs/tags/v1"]);
});

it.skipIf(process.platform === "win32")("does not follow links or open pipes in the agent's .git", async () => {
  const outside = join(root, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "secret"), "secret");
  symlinkSync(outside, join(project, ".git/refs/heads/dir"));
  symlinkSync(join(outside, "secret"), join(project, ".git/refs/heads/file"));
  execFileSync("mkfifo", [join(project, ".git/refs/heads/pipe")]);
  rmSync(join(project, ".git/HEAD"));
  symlinkSync(join(outside, "secret"), join(project, ".git/HEAD"));
  expect(JSON.stringify(await gitRefs(project))).not.toContain("secret");
  expect(Object.keys(await gitRefs(project)).sort()).toEqual(["HEAD", "refs/heads/main"]);
});

it("shortens long lists and shows no control characters", () => {
  const files = Array.from({ length: 7 }, (_, i) => ({ kind: "file" as const, name: `l${i}`, version: "" }));
  expect(droppedLines(files)).toEqual([expect.stringContaining("l0, l1, l2, l3, l4 and 2 more.")]);
  expect(droppedLines([{ kind: "file", name: "a\x1b[2Jb\n", version: "" }])[0]).toContain("a␛[2Jb␊.");
  expect(droppedLines([])).toEqual([]);
});
