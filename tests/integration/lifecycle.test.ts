// What happens to a governed session around its edges: /new, /reload, resume, Esc, /tbound off, a killed Pi.
// The real extension with a fake Pi, loaded again for every new session as Pi does. The sandbox is replaced; the test plays the agent.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import tbound from "../../src/pi/extension.ts";

const sandbox = vi.hoisted(() => ({ works: true, starts: 0, ready: Promise.resolve() }));
vi.mock("../../src/core/sandbox.ts", () => ({
  initSandbox: async () => { sandbox.starts++; await sandbox.ready; if (!sandbox.works) throw new Error("the sandbox does not work on this system"); },
  resetSandbox: async () => {}, runSandboxed: async () => { throw new Error("not used"); },
}));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" }));

const cwd = process.cwd();
const own = fileURLToPath(new URL("../../src/pi/extension.ts", import.meta.url));
type Entry = { type: "custom"; customType: string; data: { text: string } };
type Reason = "startup" | "new" | "resume" | "fork" | "reload";
let root: string, project: string, sessions: string, last: { shutdown: (why: string) => Promise<unknown> };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tbound-life-"));
  project = join(root, "project");
  sessions = join(root, "sessions");
  mkdirSync(join(root, "agent"), { recursive: true });
  mkdirSync(project);
  writeFileSync(join(project, "a.txt"), "a");
  writeFileSync(join(root, "agent", "tbound.json"), JSON.stringify({ sessionRoot: sessions }));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  vi.stubEnv("TBOUND_CONFIG", "");
  process.chdir(project);
  sandbox.works = true;
});
afterEach(async () => {
  await last.shutdown("quit");
  process.chdir(cwd);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// One loaded extension in one Pi session. `branch` is what that session's file already holds.
async function load(reason: Reason, branch: Entry[] = []) {
  const on = new Map<string, (event: object, ctx: object) => Promise<unknown>>();
  let run: (args: string, ctx: object) => Promise<void>, complete: (prefix: string) => { value: string }[], active = ["bash", "read", "web"];
  tbound({
    appendEntry: (customType: string, data: { text: string }) => branch.push({ type: "custom", customType, data }), on: (name: string, f: never) => on.set(name, f),
    registerCommand: (_name: string, c: { handler: typeof run; getArgumentCompletions: typeof complete }) => { run = c.handler; complete = c.getArgumentCompletions; },
    getFlag: () => undefined, registerFlag() {}, registerEntryRenderer() {}, registerTool() {},
    getActiveTools: () => active, setActiveTools: (t: string[]) => { active = t; },
    getAllTools: () => [{ name: "bash", sourceInfo: { path: own } }],
  } as never);
  const status: string[] = [];
  const ctx = { hasUI: false, mode: "print", ui: { notify: (t: string) => status.push(t) }, sessionManager: { getEntries: () => branch } };
  const fire = (name: string, event = {}) => on.get(name)!(event, ctx);
  await fire("session_start", { reason });
  const pi = {
    branch, tools: () => active, complete: (prefix: string) => complete(prefix).map((c) => c.value),
    cards: () => branch.map((e) => e.data.text).join("\n"),
    command: async (args: string) => { await run(args, ctx); return status.splice(0).join("\n"); },
    shutdown: (why: string) => fire("session_shutdown", { reason: why }),
    settled: async (aborted = false) => { await fire("tool_execution_end"); await fire("agent_settled", { aborted }); },
    toolCall: () => fire("tool_call", { toolName: "bash", input: { command: "ls" } }),
    prompt: async () => { const o = { cwd: project, contextFiles: [], sections: {} as Record<string, string> }; await fire("before_agent_start", { systemPromptOptions: o }); return o; },
  };
  last = pi;
  return pi;
}
const copies = () => readdirSync(sessions).map((id) => join(sessions, id, "work")).filter((p) => existsSync(p));

it.each(["new", "reload", "resume", "fork"] as const)("stays on after /%s, with the same copy and held-back changes", async (reason) => {
  const before = await load("startup");
  await before.command("on");
  const [copy] = copies();
  writeFileSync(join(copy!, "package.json"), "{}");
  await before.settled();
  await before.shutdown(reason);
  const after = await load(reason);
  expect(await after.command("")).toMatch(/^tbound is on .* 1 held back/);
  expect(copies()).toEqual([copy]);
  expect(after.tools()).toEqual(["bash", "read", "write", "edit"]);
  expect((await after.prompt()).cwd).toBe(copy);
  expect(after.cards()).toContain("still on");
  await after.command("off");
  expect(after.tools()).toEqual(["bash", "read", "web"]);
});

it("/new during a start takes over that start instead of making a second copy", async () => {
  let ready!: () => void;
  sandbox.ready = new Promise((resolve) => { ready = resolve; });
  sandbox.starts = 0;
  const before = await load("startup"), turningOn = before.command("on");
  await before.shutdown("new");
  const loading = load("new");
  ready();
  const after = await loading;
  await turningOn;
  expect(await after.command("")).toContain("tbound is on");
  expect(sandbox.starts).toBe(1);
  expect(after.tools()).toEqual(["bash", "read", "write", "edit"]);
  await after.command("off");
  expect(copies()).toEqual([]);
});

it("a failed start still blocks the tools after /new", async () => {
  sandbox.works = false;
  const before = await load("startup");
  await before.command("on");
  await before.shutdown("new");
  sandbox.works = true;
  expect(await (await load("new")).toolCall()).toMatchObject({ block: true });
});

it("a session that Pi opens again is governed, unless the user turned tbound off", async () => {
  const first = await load("startup");
  await first.command("on");
  await first.shutdown("quit");
  expect(copies()).toEqual([]);
  const again = await load("startup", first.branch);
  expect(await again.command("")).toContain("tbound is on");
  await again.command("off");
  await again.shutdown("quit");
  expect(await (await load("startup", again.branch)).command("")).toContain("tbound is off");
});

it("a stopped run is not published until the next finished run", async () => {
  const pi = await load("startup");
  await pi.command("on");
  writeFileSync(join(copies()[0]!, "half.txt"), "x");
  await pi.settled(true);
  expect(existsSync(join(project, "half.txt"))).toBe(false);
  expect(pi.cards()).toContain("run stopped");
  await pi.settled();
  expect(existsSync(join(project, "half.txt"))).toBe(true);
});

it("tells the model to leave the copy after /tbound off", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const copy = copies()[0]!;
  await pi.shutdown("reload");
  const after = await load("reload", pi.branch);
  await after.command("off");
  const { sections } = await after.prompt();
  expect(sections.tbound).toContain(copy);
  expect(sections.tbound).toContain(`Work in ${process.cwd()}`);
});

it("keeps other users out of the copy, and reports the copy of a killed Pi without deleting it", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const mine = join(copies()[0]!, "..");
  if (process.platform !== "win32") expect(statSync(mine).mode & 0o777).toBe(0o700);
  expect(Number(readFileSync(join(mine, "meta", "pid"), "utf8"))).toBe(process.pid);
  await pi.command("off");
  const dead = join(sessions, "dead");
  mkdirSync(join(dead, "work"), { recursive: true });
  mkdirSync(join(dead, "meta"));
  writeFileSync(join(dead, "meta", "pid"), String(2 ** 30)); // above every real process id
  await pi.command("on");
  expect(JSON.stringify(pi.branch)).toContain(`may hold unpublished changes. Delete it when you do not need it: ${dead}`);
  expect(copies()).toContain(join(dead, "work"));
});

it("node_modules and .venv stay in the copy, and new or empty folders that stay behind are named", async () => {
  mkdirSync(join(project, "node_modules", "old"), { recursive: true });
  writeFileSync(join(project, "node_modules", "old", "i.js"), "1");
  const pi = await load("startup");
  await pi.command("on");
  const copy = copies()[0]!;
  expect(readFileSync(join(copy, "node_modules", "old", "i.js"), "utf8")).toBe("1");
  mkdirSync(join(copy, ".venv", "bin"), { recursive: true });
  writeFileSync(join(copy, ".venv", "bin", "activate"), "x");
  mkdirSync(join(copy, "uploads"));
  writeFileSync(join(copy, "node_modules", "old", "i.js"), "2");
  await pi.settled();
  expect(pi.cards()).toContain("dropped, not in your project: .venv, uploads/.");
  expect(readFileSync(join(project, "node_modules", "old", "i.js"), "utf8")).toBe("1");
  expect(existsSync(join(project, ".venv"))).toBe(false);
});

it("says at the start that git will not work in a subfolder of a repository", async () => {
  mkdirSync(join(root, ".git"));
  const pi = await load("startup");
  await pi.command("on");
  expect(JSON.stringify(pi.branch)).toContain("Git will not work for the agent");
});

it("suggests commands only until the word is complete, so one Enter runs it", async () => {
  const pi = await load("startup");
  expect(pi.complete("o")).toEqual(["on", "off"]);
  expect(pi.complete("on")).toEqual([]);
});
