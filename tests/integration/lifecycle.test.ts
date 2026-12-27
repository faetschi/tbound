// What happens to a governed session around its edges: /new, /reload, resume, Esc, /tbound off, a killed Pi.
// The real extension with a fake Pi, loaded again for every new session as Pi does. The sandbox is replaced; the test plays the agent.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { leftovers, Session } from "../../src/core/session.ts";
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
let root: string, project: string, sessions: string, last: { shutdown: (why: string) => Promise<unknown>; toolCall: () => Promise<unknown> }, loadingFooter: string[];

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
  sandbox.ready = Promise.resolve();
});
afterEach(async () => {
  await last.shutdown("quit");
  process.chdir(cwd);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// One loaded extension in one Pi session. `branch` is what that session's file already holds.
async function load(reason: Reason, branch: Entry[] = [], { mode = "print", active = ["bash", "read", "web"], busy = false } = {}) {
  const on = new Map<string, (event: object, ctx: object) => Promise<unknown>>();
  let run: (args: string, ctx: object) => Promise<void>, complete: (prefix: string) => { value: string }[];
  let stale = false;
  const live = <A extends unknown[], R>(f: (...args: A) => R) => (...args: A): R => { if (stale) throw new Error("ctx is stale"); return f(...args); };
  tbound({
    appendEntry: live((customType: string, data: { text: string }) => { branch.push({ type: "custom", customType, data }); }), on: (name: string, f: never) => on.set(name, f),
    registerCommand: (_name: string, c: { handler: typeof run; getArgumentCompletions: typeof complete }) => { run = c.handler; complete = c.getArgumentCompletions; },
    getFlag: () => undefined, registerFlag() {}, registerEntryRenderer() {}, registerTool() {},
    getActiveTools: live(() => active), setActiveTools: live((t: string[]) => { active = t; }),
    getAllTools: () => [{ name: "bash", sourceInfo: { path: own } }],
  } as never);
  const status: string[] = [];
  const footer: string[] = [];
  const ui = { notify: (t: string) => status.push(t), setStatus: (_key: string, t: string) => footer.push(t), theme: { fg: (_color: string, t: string) => t } };
  let aborts = 0;
  const ctx = { get hasUI() { return live(() => mode === "tui")(); }, mode, ui, sessionManager: { getEntries: () => branch }, isIdle: () => !busy, abort: () => { aborts++; busy = false; } };
  const fire = (name: string, event = {}) => on.get(name)!(event, ctx);
  loadingFooter = footer;
  const pi = {
    branch, goStale: () => { stale = true; }, tools: () => active, complete: (prefix: string) => complete(prefix).map((c) => c.value),
    cards: () => branch.map((e) => e.data.text).join("\n"), aborts: () => aborts,
    command: async (args: string) => { await run(args, ctx); return status.splice(0).join("\n"); },
    shutdown: (why: string) => fire("session_shutdown", { reason: why }),
    settled: async (aborted = false) => { await fire("tool_execution_end"); await fire("agent_settled", { aborted }); },
    toolCall: () => fire("tool_call", { toolName: "bash", input: { command: "ls" } }),
    prompt: async () => { const o = { cwd: project, contextFiles: [], sections: {} as Record<string, string> }; await fire("before_agent_start", { systemPromptOptions: o }); return o; },
  };
  last = pi;
  await fire("session_start", { reason });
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
  expect((await after.prompt()).sections.tbound).toContain(copy); // also when this chat only says "still on"
});

// Pi keeps tbound's short tool list over a /reload, so the list it reports there is not the user's.
it("/tbound off gives all tools back after /reload, also one that the reload added", async () => {
  const before = await load("startup", [], { active: ["bash", "read", "grep"] });
  await before.command("on");
  await before.shutdown("reload");
  const after = await load("reload", before.branch, { active: [...before.tools(), "added"] });
  await after.command("off");
  expect(after.tools().sort()).toEqual(["added", "bash", "grep", "read"]); // not write and edit, which only tbound had switched on
});

it("a fork from before the /tbound off stays off, also when Pi opens it again", async () => {
  const first = await load("startup");
  await first.command("on");
  const copied = [...first.branch];
  await first.command("off");
  await first.shutdown("fork");
  const fork = await load("fork", copied);
  expect(await fork.command("")).toContain("tbound is off");
  await fork.shutdown("quit");
  expect(await (await load("startup", copied)).command("")).toContain("tbound is off");
});

// The start is still running when Pi loads the next session.
async function newDuringStart() {
  let ready!: () => void;
  sandbox.ready = new Promise((resolve) => { ready = resolve; });
  sandbox.starts = 0;
  const before = await load("startup"), turningOn = before.command("on");
  await before.shutdown("new");
  before.goStale();
  const loading = load("new", [], { mode: "tui" });
  expect(loadingFooter.at(-1)).toContain("preparing copy");
  ready();
  const after = await loading;
  await turningOn; // the old session must not touch Pi any more
  return after;
}

it("/new during a start takes over that start instead of making a second copy", async () => {
  const after = await newDuringStart();
  expect(await after.command("")).toContain("tbound is on");
  expect(sandbox.starts).toBe(1);
  expect(after.tools()).toEqual(["bash", "read", "write", "edit"]);
  await after.command("off");
  expect(copies()).toEqual([]);
});

it("a start that fails after /new says why, and blocks the tools", async () => {
  sandbox.works = false;
  const after = await newDuringStart();
  expect(after.cards()).toContain("could not start: the sandbox does not work on this system");
  expect(await after.toolCall()).toMatchObject({ block: true });
});

it("a failed start still blocks the tools after /new", async () => {
  sandbox.works = false;
  const before = await load("startup");
  await before.command("on");
  await before.shutdown("new");
  const after = await load("new");
  expect(await after.toolCall()).toMatchObject({ block: true });
  await after.shutdown("quit");
  expect(await (await load("startup", after.branch)).toolCall()).toMatchObject({ block: true }); // Pi opened again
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

it.each(["after a stopped run", "during a run"])("quitting %s publishes nothing of it, keeps the copy and names it", async (when) => {
  const said: string[] = [];
  const once = vi.spyOn(process, "once").mockImplementation(((_event: string, print: () => void) => { print(); return process; }) as never);
  const write = vi.spyOn(process.stderr, "write").mockImplementation((text) => { said.push(String(text)); return true; });
  try {
    const before = await load("startup", [], { mode: "tui" });
    await before.command("on");
    const copy = copies()[0]!;
    await before.prompt();
    writeFileSync(join(copy, "half.txt"), "x");
    if (when === "after a stopped run") await before.settled(true); // quitting during a run: Pi never says that it ended
    await before.shutdown("reload"); // the reload must not forget the stop
    const pi = await load("reload", before.branch, { mode: "tui" });
    await pi.shutdown("quit");
    expect(existsSync(join(project, "half.txt"))).toBe(false);
    expect(existsSync(join(copy, "half.txt"))).toBe(true);
    expect(said.join("")).toMatch(/half\.txt[^]*work/);
  } finally {
    once.mockRestore();
    write.mockRestore();
  }
});

it("a stopped run that changed nothing leaves no copy behind", async () => {
  const pi = await load("startup", [], { mode: "tui" });
  await pi.command("on");
  await pi.prompt();
  await pi.settled(true);
  await pi.shutdown("quit");
  expect(copies()).toEqual([]);
});

// A lab run at its time limit, the user's own choice to publish at the end, and a "!command" after a finished run.
it.each([["print", "each-run", "during"], ["tui", "end", "during"], ["tui", "each-run", "after"]])("quitting still publishes (%s mode, publish: %s, %s a run)", async (mode, publish, when) => {
  writeFileSync(join(root, "agent", "tbound.json"), JSON.stringify({ sessionRoot: sessions, publish }));
  const pi = await load("startup", [], { mode });
  await pi.command("on");
  await pi.prompt();
  if (when === "after") await pi.settled();
  writeFileSync(join(copies()[0]!, "half.txt"), "x");
  await pi.shutdown("quit");
  expect(existsSync(join(project, "half.txt"))).toBe(true);
});

it.each(["before", "after"] as const)("tells the model to leave the copy when /tbound off comes %s a /reload", async (when) => {
  const pi = await load("startup");
  await pi.command("on");
  const copy = copies()[0]!;
  if (when === "before") await pi.command("off");
  await pi.shutdown("reload");
  const after = await load("reload", pi.branch);
  if (when === "after") await after.command("off");
  const { sections } = await after.prompt();
  expect(sections.tbound).toContain(copy);
  expect(sections.tbound).toContain(`Work in ${process.cwd()}`);
});

it("every published card warns while a change is held back, also one from an earlier run", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const copy = copies()[0]!;
  writeFileSync(join(copy, "package.json"), "{}");
  await pi.settled();
  writeFileSync(join(copy, "order.js"), "x");
  await pi.settled();
  expect(JSON.stringify(pi.branch.at(-1))).toMatch(/order\.js.*may not work/);
});

it("keeps other users out of the copy, and reports the copy of a killed Pi without deleting it", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const mine = join(copies()[0]!, "..");
  if (process.platform !== "win32") expect(statSync(mine).mode & 0o777).toBe(0o700);
  expect(parseInt(readFileSync(join(mine, "meta", "pid"), "utf8"))).toBe(process.pid);
  await pi.command("off");
  const dead = join(sessions, "dead");
  mkdirSync(join(dead, "work"), { recursive: true });
  mkdirSync(join(dead, "meta"));
  writeFileSync(join(dead, "meta", "pid"), String(2 ** 30)); // above every real process id
  await pi.command("on");
  expect(JSON.stringify(pi.branch)).toContain(`may hold unpublished changes. Delete it when you do not need it: ${JSON.stringify(dead).slice(1, -1)}`); // escaped as in the JSON, for Windows paths
  expect(copies()).toContain(join(dead, "work"));
});

it.runIf(process.platform === "linux")("a copy counts as left behind when another program now has its Pi's process id", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const mine = join(copies()[0]!, "..");
  expect(leftovers(sessions)).toEqual([]);
  writeFileSync(join(mine, "meta", "pid"), `${process.pid} 1`);
  expect(leftovers(sessions)).toEqual([mine]);
});

it.each([".venv", "venv"])("node_modules and %s stay in the copy, and new or empty folders that stay behind are named", async (venv) => {
  mkdirSync(join(project, "node_modules", "old"), { recursive: true });
  writeFileSync(join(project, "node_modules", "old", "i.js"), "1");
  const pi = await load("startup");
  await pi.command("on");
  const copy = copies()[0]!;
  expect(readFileSync(join(copy, "node_modules", "old", "i.js"), "utf8")).toBe("1");
  mkdirSync(join(copy, venv, "bin"), { recursive: true });
  writeFileSync(join(copy, venv, "bin", "activate"), "x");
  mkdirSync(join(copy, "uploads"));
  writeFileSync(join(copy, "node_modules", "old", "i.js"), "2");
  await pi.settled();
  expect(pi.cards()).toMatch(new RegExp(`dropped, not in your project: (${venv}, uploads/|uploads/, ${venv})\\.`));
  expect(readFileSync(join(project, "node_modules", "old", "i.js"), "utf8")).toBe("1");
  expect(existsSync(join(project, venv))).toBe(false);
});

it.each(["a subfolder of a repository", "a linked worktree"])("says at the start that git will not work in %s", async (where) => {
  if (where === "a linked worktree") writeFileSync(join(project, ".git"), "gitdir: /elsewhere");
  else mkdirSync(join(root, ".git"));
  const pi = await load("startup");
  await pi.command("on");
  expect(JSON.stringify(pi.branch)).toContain("Git will not work for the agent");
});

it("suggests commands only until the word is complete, so one Enter runs it", async () => {
  const pi = await load("startup");
  expect(pi.complete("o")).toEqual(["on", "off"]);
  expect(pi.complete("on")).toEqual([]);
});

// The last publish takes time. Until it is done, nothing may run as plain Pi, and at a quit nothing may run at all.
function slowFinish() {
  let release = () => {};
  const waiting = new Promise<void>((r) => { release = r; });
  const finish = Session.prototype.finish;
  const spy = vi.spyOn(Session.prototype, "finish").mockImplementation(async function (this: Session) { await waiting; return finish.call(this); });
  return { started: () => vi.waitFor(() => expect(spy).toHaveBeenCalled()), release };
}

it("refuses a tool call while /tbound off publishes, and is plain Pi only after it", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const publish = slowFinish();
  const off = pi.command("off");
  await publish.started();
  expect(await pi.toolCall()).toMatchObject({ block: true, reason: expect.stringContaining("turning off") });
  expect(await pi.command("on")).toBe("tbound is still turning off"); // no second copy while the first one is still published
  expect(copies()).toHaveLength(1);
  publish.release();
  await off;
  expect(await pi.toolCall()).toBeUndefined();
  vi.restoreAllMocks();
});

it("refuses every tool call from the moment Pi quits, also after the last publish", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const [copy] = copies();
  writeFileSync(join(copy!, "late.txt"), "x");
  const publish = slowFinish();
  const quitting = pi.shutdown("quit"); // what Pi does at the time limit of a lab run
  await publish.started();
  expect(await pi.toolCall()).toMatchObject({ block: true });
  publish.release();
  await quitting;
  expect(readFileSync(join(project, "late.txt"), "utf8")).toBe("x"); // still published
  expect(await pi.toolCall()).toMatchObject({ block: true });
  vi.restoreAllMocks();
});

it.each(["new", "reload"] as const)("/%s while tbound turns off: the tools refuse until the publish is done, and it stays off", async (reason) => {
  const before = await load("startup");
  await before.command("on");
  const publish = slowFinish();
  const off = before.command("off");
  await publish.started();
  await before.shutdown(reason);
  before.goStale();
  const next = load(reason, reason === "reload" ? before.branch : []);
  await new Promise((r) => setTimeout(r, 20));
  expect(await last.toolCall()).toMatchObject({ block: true, reason: expect.stringContaining("turning off") });
  publish.release();
  await off;
  const after = await next;
  expect(await after.toolCall()).toBeUndefined();
  expect(after.cards()).toContain("off. 0 changes applied");
  expect(copies()).toHaveLength(0);
  vi.restoreAllMocks();
});

it("quitting while tbound turns off waits for the last publish", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const publish = slowFinish();
  const off = pi.command("off");
  await publish.started();
  let ended = false;
  const quitting = pi.shutdown("quit").then(() => { ended = true; });
  await new Promise((r) => setTimeout(r, 20));
  expect(ended).toBe(false);
  publish.release();
  await Promise.all([off, quitting]);
  vi.restoreAllMocks();
});

it("/tbound off stops a run that still works, like Esc", async () => {
  const pi = await load("startup", [], { busy: true });
  await pi.command("on");
  await pi.command("off");
  expect(pi.aborts()).toBe(1);
});

it("says so when the last publish failed, and keeps the copy", async () => {
  const pi = await load("startup");
  await pi.command("on");
  vi.spyOn(Session.prototype, "settle").mockRejectedValue(new Error("disk full"));
  await pi.command("off");
  expect(pi.cards()).toContain("the last publish failed: disk full");
  expect(pi.cards()).not.toContain("0 changes applied");
  expect(copies()).toHaveLength(1);
  vi.restoreAllMocks();
});
