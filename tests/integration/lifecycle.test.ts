// What happens to a governed session around its edges: /new, /reload, resume, Esc, /tbound off, a killed Pi.
// The real extension with a fake Pi, loaded again for every new session as Pi does. The sandbox is replaced; the test plays the agent.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listKept } from "../../src/core/kept.ts";
import { leftovers, Session } from "../../src/core/session.ts";
import tbound from "../../src/pi/extension.ts";

const sandbox = vi.hoisted(() => ({ works: true, starts: 0, ready: Promise.resolve() }));
vi.mock("../../src/core/sandbox.ts", () => ({
  initSandbox: async () => { sandbox.starts++; await sandbox.ready; if (!sandbox.works) throw new Error("the sandbox does not work on this system"); },
  resetSandbox: async () => {}, runSandboxed: async () => { throw new Error("not used"); },
}));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" }));

const cwd = process.cwd();
let ids = 0;
const own = fileURLToPath(new URL("../../src/pi/extension.ts", import.meta.url));
type Entry = { type: string; id: string; customType: string; data?: { text: string }; content?: string; details?: unknown };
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
  vi.restoreAllMocks();
  await last.shutdown("quit");
  process.chdir(cwd);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// One loaded extension in one Pi session. `branch` is what that session's file already holds.
async function load(reason: Reason, branch: Entry[] = [], { mode = "print", active = ["bash", "read", "web"], busy = false, chat = "chat", saved = true } = {}) {
  const on = new Map<string, (event: object, ctx: object) => Promise<unknown>>();
  let run: (args: string, ctx: object) => Promise<void>, complete: (prefix: string) => { value: string }[];
  let stale = false;
  const live = <A extends unknown[], R>(f: (...args: A) => R) => (...args: A): R => { if (stale) throw new Error("ctx is stale"); return f(...args); };
  tbound({
    appendEntry: live((customType: string, data: { text: string }) => { branch.push({ type: "custom", id: `e${ids++}`, customType, data }); }), on: (name: string, f: never) => on.set(name, f),
    registerCommand: (_name: string, c: { handler: typeof run; getArgumentCompletions: typeof complete }) => { run = c.handler; complete = c.getArgumentCompletions; },
    getFlag: () => undefined, registerFlag() {}, registerEntryRenderer() {}, registerTool() {},
    getActiveTools: live(() => active), setActiveTools: live((t: string[]) => { active = t; }),
    getAllTools: () => [{ name: "bash", sourceInfo: { path: own } }],
  } as never);
  const status: string[] = [];
  const footer: string[] = [];
  const ui = { select: async () => "Turn off without them", notify: (t: string) => status.push(t), setStatus: (_key: string, t: string) => footer.push(t), theme: { fg: (_color: string, t: string) => t } };
  let aborts = 0;
  const ctx = { get hasUI() { return live(() => mode === "tui")(); }, mode, ui, sessionManager: { getEntries: () => branch, getBranch: () => branch, getSessionId: () => chat, getSessionFile: () => join(root, "agent", saved ? "tbound.json" : "not-written-yet.jsonl") }, isIdle: () => !busy, abort: () => { aborts++; busy = false; } };
  const fire = (name: string, event = {}) => on.get(name)!(event, ctx);
  loadingFooter = footer;
  const pi = {
    branch, goStale: () => { stale = true; }, tools: () => active, complete: (prefix: string) => complete(prefix).map((c) => c.value),
    cards: () => branch.map((e) => e.data?.text ?? "").join("\n"), footer: () => footer.at(-1), aborts: () => aborts,
    command: async (args: string) => { await run(args, ctx); return status.splice(0).join("\n"); },
    shutdown: (why: string) => fire("session_shutdown", { reason: why }),
    settled: async (aborted = false) => { await fire("tool_execution_end"); await fire("agent_settled", { aborted }); },
    toolCall: () => fire("tool_call", { toolName: "bash", input: { command: "ls" } }),
    // `told`: the message that the extension adds for the model. Pi saves it in the chat.
    prompt: async () => {
      const o = { cwd: project, contextFiles: [], sections: {} as Record<string, string> };
      const r = (await fire("before_agent_start", { systemPromptOptions: o })) as { message: { customType: string; content: string } } | undefined;
      if (r) branch.push({ type: "custom_message", id: `e${ids++}`, ...r.message });
      return { ...o, told: r?.message.content };
    },
    bang: async (command: string) => {
      const { operations } = (await fire("user_bash", { command })) as { operations: { exec: (...args: unknown[]) => Promise<unknown> } };
      return operations.exec(command, project, { onData() {} });
    },
  };
  last = pi;
  await fire("session_start", { reason });
  return pi;
}
const copies = () => readdirSync(sessions).map((id) => join(sessions, id, "work", "project")).filter((p) => existsSync(p));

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

it.each(["after a stopped run", "during a run"])("quitting %s publishes nothing of it, names it, and it waits for this chat", async (when) => {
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
    expect(existsSync(copy)).toBe(false);
    expect(said.join("")).toMatch(/not in your project, from the run you stopped: half\.txt[^]*come back when you open this chat again[^]*tbound-kept/);
    rmSync(sessions, { recursive: true }); // the machine was restarted
    writeFileSync(join(project, "b.txt"), "by the user");
    const again = await load("startup", pi.branch, { mode: "tui" });
    expect(again.cards()).toContain("back in the copy, from the run you stopped: half.txt");
    const { told } = await again.prompt();
    expect(told).toContain(`new copy of the user's project: ${copies()[0]}. Earlier copies are gone, also ${copy}.`);
    expect(told).toContain("not in the project yet are in the new copy too: half.txt");
    await again.shutdown("quit"); // without another run: it still waits
    expect(existsSync(join(project, "half.txt"))).toBe(false);
    const third = await load("startup", again.branch, { mode: "tui" });
    await third.settled();
    expect(readFileSync(join(project, "half.txt"), "utf8")).toBe("x");
    expect(readFileSync(join(project, "b.txt"), "utf8")).toBe("by the user");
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
  expect(JSON.stringify(pi.branch.at(-1))).toMatch(/order\.js.*may need a change that is still held back/);
});

it("keeps other users out of the copy, and reports the copy of a killed Pi without deleting it", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const mine = join(copies()[0]!, "..", "..");
  if (process.platform !== "win32") expect(statSync(mine).mode & 0o777).toBe(0o700);
  expect(parseInt(readFileSync(join(mine, "meta", "pid"), "utf8"))).toBe(process.pid);
  await pi.command("off");
  const dead = join(sessions, "dead");
  mkdirSync(join(dead, "work", "project"), { recursive: true });
  mkdirSync(join(dead, "meta"));
  writeFileSync(join(dead, "meta", "pid"), String(2 ** 30)); // above every real process id
  await pi.command("on");
  expect(JSON.stringify(pi.branch)).toContain(`may hold unpublished changes. Delete it when you do not need it: ${JSON.stringify(dead).slice(1, -1)}`); // escaped as in the JSON, for Windows paths
  expect(copies()).toContain(join(dead, "work", "project"));
  expect(leftovers(sessions, "/another/project")).toEqual([dead]); // from before the project was noted
  writeFileSync(join(dead, "meta", "pid"), `${2 ** 30} \n${project}`);
  expect(leftovers(sessions, "/another/project")).toEqual([]);
  expect(leftovers(sessions, project)).toEqual([dead]);
});

it.runIf(process.platform === "linux")("a copy counts as left behind when another program now has its Pi's process id", async () => {
  const pi = await load("startup");
  await pi.command("on");
  const mine = join(copies()[0]!, "..", "..");
  expect(leftovers(sessions, project)).toEqual([]);
  writeFileSync(join(mine, "meta", "pid"), `${process.pid} 1`);
  expect(leftovers(sessions, project)).toEqual([mine]);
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

const kept = () => { const dir = join(root, "agent", "tbound-kept"); return existsSync(dir) ? readdirSync(dir) : []; };
const quiet = () => vi.spyOn(process, "once").mockImplementation((() => process) as never); // no text at the end of the test run

it("held-back changes come back for review when the user quits Pi and opens the chat again, also after a restart of the machine", async () => {
  quiet();
  writeFileSync(join(project, "Makefile"), "mine");
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  const copy = copies()[0]!;
  mkdirSync(join(copy, ".github"));
  writeFileSync(join(copy, ".github", "ci.yml"), "ci");
  writeFileSync(join(copy, "Makefile"), "the agent's");
  rmSync(join(copy, "a.txt")); // a deletion waits too
  await first.settled();
  expect(await first.command("")).toContain("3 held back");
  await first.shutdown("quit");
  expect(copies()).toEqual([]);
  rmSync(sessions, { recursive: true });
  writeFileSync(join(project, "Makefile"), "mine, changed meanwhile");

  const again = await load("startup", first.branch, { mode: "tui" });
  const status = await again.command("");
  expect(status).toContain("3 held back");
  expect(status).toContain("Makefile · you changed it too");
  expect(again.footer()).toContain("3 held back");
  expect(readFileSync(join(copies()[0]!, ".github", "ci.yml"), "utf8")).toBe("ci");
  expect(existsSync(join(copies()[0]!, "a.txt"))).toBe(false);
  expect(kept()).toEqual([]);
  await again.settled(); // the gate comes to the same result, and does not announce them as new
  expect(await again.command("")).toContain("3 held back");
  expect(readFileSync(join(project, "Makefile"), "utf8")).toBe("mine, changed meanwhile");
  expect(existsSync(join(project, "a.txt"))).toBe(true);
  expect(again.cards().split("held back for your review")).toHaveLength(2);
});

it.each(["quits and opens the chat again", "turns tbound off and on"])("a discarded file stays held back after the user %s", async (how) => {
  quiet();
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  const settle = vi.spyOn(Session.prototype, "settle");
  await first.settled();
  const session = settle.mock.contexts[0] as Session;
  settle.mockRestore();
  await session.discardHeldBack({ path: "run.sh", rule: "x" }); // and nothing else waits
  if (how === "quits and opens the chat again") {
    await first.shutdown("quit");
    expect(kept()).toEqual([]);
  } else await first.command("off");
  const again = how === "quits and opens the chat again" ? await load("startup", first.branch, { mode: "tui" }) : first;
  if (again === first) await first.command("on");
  if (how === "turns tbound off and on") { // also with check mode in between, which has no review
    const settings = join(root, "agent", "tbound.json");
    await first.command("off");
    writeFileSync(settings, JSON.stringify({ sessionRoot: sessions, mode: "check" }));
    await first.command("on");
    await first.command("off");
    writeFileSync(settings, JSON.stringify({ sessionRoot: sessions }));
    await first.command("on");
  }
  writeFileSync(join(copies()[0]!, "run.sh"), "half");
  await again.settled();
  expect(existsSync(join(project, "run.sh"))).toBe(false);
  expect(await again.command("")).toContain("run.sh · you discarded an earlier version");
  await again.shutdown("quit"); // now it waits itself
  const third = await load("startup", again.branch, { mode: "tui" });
  await third.settled();
  expect(existsSync(join(project, "run.sh"))).toBe(false);
});

it("another chat only hears where the changes are, and another project hears nothing", async () => {
  quiet();
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  writeFileSync(join(copies()[0]!, "Makefile"), "x");
  await first.settled();
  await first.shutdown("quit");
  const [id] = kept();
  const other = await load("startup", [], { mode: "tui", chat: "another" });
  await other.command("on");
  expect(JSON.stringify(other.branch)).toMatch(/from another chat: Makefile\. Open that chat again/);
  expect(existsSync(join(copies()[0]!, "Makefile"))).toBe(false);
  expect(await other.command("")).toContain("0 held back");
  await other.shutdown("resume"); // tbound stays on with this copy, and the first chat gets its change back in it
  const resumed = await load("resume", first.branch, { mode: "tui" });
  expect(await resumed.command("")).toContain("Makefile");
  expect(kept()).toEqual([]);
  await resumed.shutdown("quit");
  expect(kept()).not.toEqual([id]);

  mkdirSync(join(root, "elsewhere"));
  process.chdir(join(root, "elsewhere"));
  const stranger = await load("startup", [], { mode: "tui", chat: "third" });
  await stranger.command("on");
  expect(JSON.stringify(stranger.branch)).not.toContain("Makefile");
});

it("what no longer fits is named and stays saved, and is not tried again", async () => {
  quiet();
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  mkdirSync(join(copies()[0]!, ".github"));
  writeFileSync(join(copies()[0]!, ".github", "ci.yml"), "x");
  writeFileSync(join(copies()[0]!, "Makefile"), "x");
  await first.settled();
  await first.shutdown("quit");
  writeFileSync(join(project, ".github"), "a file now");
  const again = await load("startup", first.branch, { mode: "tui" });
  expect(again.cards()).toContain("could not put back: .github/ci.yml");
  expect(JSON.stringify(again.branch)).not.toContain("no chat can bring them back"); // said once is enough
  expect(await again.command("")).toMatch(/^tbound is on .* 1 held back/);
  const [id] = kept(), files = join(root, "agent", "tbound-kept", id!, "files");
  expect(readFileSync(join(files, ".github", "ci.yml"), "utf8")).toBe("x");
  expect(existsSync(join(copies()[0]!, "Makefile"))).toBe(true);
  expect(existsSync(join(files, "Makefile"))).toBe(false); // back in the copy, so no second one stays behind
  await again.shutdown("quit");
  const third = await load("startup", again.branch, { mode: "tui" });
  expect(third.cards().split("could not put back")).toHaveLength(2);
});

it.each(["the user turned tbound off without them", "nobody is at the screen (a lab run)"])("keeps nothing when %s", async (why) => {
  quiet();
  const pi = await load("startup", [], { mode: why.startsWith("the user") ? "tui" : "json" });
  await pi.command("on");
  writeFileSync(join(copies()[0]!, "Makefile"), "x");
  await pi.settled();
  if (why.startsWith("the user")) {
    await pi.command("off");
    expect(pi.cards()).toContain("off. 0 changes applied, 1 held back");
  }
  await pi.shutdown("quit");
  expect(kept()).toEqual([]);
});

// The review screen itself: review.test.ts. Here the user has just closed it.
it("tells the model once what the user discarded, also when Pi was reloaded in between", async () => {
  const pi = await load("startup");
  await pi.command("on");
  expect((await pi.prompt()).told).toBeUndefined(); // a new chat, as in every lab run, gets no message
  const { reviewedCard } = await import("../../src/pi/cards.ts");
  pi.branch.push({ type: "custom", id: "discard", customType: "tbound-card", data: reviewedCard([], ["run.sh", "Makefile"], (p) => p === "run.sh") });
  await pi.shutdown("reload");
  const after = await load("reload", pi.branch);
  const { told } = await after.prompt();
  expect(told).toContain("discarded them: run.sh (the file does not exist any more), Makefile (it is the user's version again)");
  expect((await after.prompt()).told).toBeUndefined();
  await after.shutdown("reload");
  expect((await (await load("reload", after.branch)).prompt()).told).toBeUndefined();
});

it("counts a ! command in the footer at once", async () => {
  const pi = await load("startup", [], { mode: "tui" });
  await pi.command("on");
  await pi.bang("cat ~/.ssh/id_rsa");
  expect(pi.footer()).toContain("1 denied");
});

it("/tbound names what a stopped run left unpublished", async () => {
  const pi = await load("startup");
  await pi.command("on");
  await pi.prompt();
  writeFileSync(join(copies()[0]!, "half.txt"), "x");
  await pi.settled(true);
  expect(await pi.command("")).toContain("not in your project yet, published after the next finished run: half.txt");
  await pi.settled();
  expect(await pi.command("")).not.toContain("half.txt");
});

it("changes stay with the last chat that Pi saved when the user quits right after /new", async () => {
  quiet();
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  writeFileSync(join(copies()[0]!, "Makefile"), "x");
  await first.settled();
  await first.shutdown("new");
  const empty = await load("new", [], { mode: "tui", chat: "never saved", saved: false });
  expect(await empty.command("")).toContain("1 held back");
  await empty.shutdown("quit");
  const again = await load("startup", first.branch, { mode: "tui" });
  expect(await again.command("")).toContain("Makefile");
  expect(again.cards()).toContain("still held back from before you quit Pi: Makefile");
});

it("does not send the user to a chat that cannot be opened", async () => {
  quiet();
  const first = await load("startup", [], { mode: "tui", chat: "never saved", saved: false });
  await first.command("on");
  writeFileSync(join(copies()[0]!, "Makefile"), "x");
  await first.settled();
  await first.shutdown("quit");
  const other = await load("startup", [], { mode: "tui" });
  await other.command("on");
  expect(JSON.stringify(other.branch)).toMatch(/no chat can bring them back: Makefile\. Copies/);
});

async function quitWithMakefile() {
  quiet();
  writeFileSync(join(project, "Makefile"), "mine");
  const first = await load("startup", [], { mode: "tui" });
  await first.command("on");
  writeFileSync(join(copies()[0]!, "Makefile"), "the agent's");
  await first.settled();
  await first.shutdown("quit");
  return first;
}

it.skipIf(process.platform === "win32")("never writes through a link that the project has by now", async () => {
  const first = await quitWithMakefile(), outside = join(root, "outside");
  writeFileSync(outside, "do not touch");
  rmSync(join(project, "Makefile"));
  symlinkSync(outside, join(project, "Makefile"));
  const again = await load("startup", first.branch, { mode: "tui" });
  expect(readFileSync(outside, "utf8")).toBe("do not touch");
  expect(again.cards()).toContain("could not put back: Makefile");
});

it.skipIf(process.platform === "win32")("brings back a change to a read-only file, and the copies for a review by hand", async () => {
  const first = await quitWithMakefile();
  chmodSync(join(project, "Makefile"), 0o444);
  const again = await load("startup", first.branch, { mode: "tui" });
  expect(readFileSync(join(copies()[0]!, "Makefile"), "utf8")).toBe("the agent's");
  expect(readFileSync(join(copies()[0]!, "..", "..", "meta", "review", "changes.patch"), "utf8")).toContain("the agent's");
  expect(await again.command("")).toContain("1 held back");
  chmodSync(join(project, "Makefile"), 0o644);
});

it("two Pis that open the same chat: one gets the changes, the other still starts", async () => {
  const first = await quitWithMakefile(), folder = join(root, "agent", "tbound-kept"), [id] = kept();
  renameSync(join(folder, id!), join(folder, `${id}.${process.ppid}`)); // another Pi is putting them back
  const second = await load("startup", first.branch, { mode: "tui" });
  expect(await second.command("")).toMatch(/^tbound is on .* 0 held back/);
  expect(second.footer()).toContain("tbound ● on");
  await second.shutdown("quit");
  renameSync(join(folder, `${id}.${process.ppid}`), join(folder, `${id}.${2 ** 30}`)); // it was killed meanwhile
  expect(listKept(folder, project)).toHaveLength(1);
  expect(await (await load("startup", first.branch, { mode: "tui" })).command("")).toContain("1 held back");
  expect(kept()).toEqual([]);
});

it("says nothing about a new copy when tbound is off again before the next prompt", async () => {
  const first = await quitWithMakefile();
  const again = await load("startup", first.branch, { mode: "tui" });
  await again.command("off");
  expect((await again.prompt()).told).toBeUndefined();
  await again.command("on"); // and later only about the copy that exists
  const { told } = await again.prompt();
  expect(told).toContain(copies()[0]);
  expect(told!.split("You now work in")).toHaveLength(2);
});
