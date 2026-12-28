// Full mode: what Pi's tools and the user's "!" commands do while tbound is on. The real extension with a fake Pi that keeps
// the registered tools. The sandbox is replaced: it only notes what it was asked to run.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPolicy } from "../../src/core/config.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import { Session } from "../../src/core/session.ts";
import tbound from "../../src/pi/extension.ts";
import { lostHint } from "../../src/pi/tools.ts";

const box = vi.hoisted(() => ({ ran: [] as unknown[], works: true, timedOut: false }));
vi.mock("../../src/core/sandbox.ts", () => ({
  initSandbox: async () => { if (!box.works) throw new Error("no sandbox"); }, resetSandbox: async () => {},
  runSandboxed: async (command: string, _paths: unknown, _policy: unknown, { timeoutMs }: { timeoutMs?: number }) => {
    box.ran.push([command, timeoutMs]);
    return { exitCode: 0, timedOut: box.timedOut, violations: [], durationMs: 1 };
  },
}));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" }));

const cwd = process.cwd(), own = fileURLToPath(new URL("../../src/pi/extension.ts", import.meta.url));
type Tool = { name: string; execute: (id: string, params: object) => Promise<unknown> };
let root: string, project: string, active: string[], tools: Map<string, Tool>;
let fire: (name: string, event?: object) => Promise<any>, command: (args: string) => Promise<void>;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "tbound-tools-")));
  project = join(root, "project");
  mkdirSync(project);
  mkdirSync(join(root, "agent"));
  writeFileSync(join(project, "a.txt"), "real");
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  vi.stubEnv("TBOUND_CONFIG", "");
  process.chdir(project);
  Object.assign(box, { ran: [], works: true, timedOut: false });
});
afterEach(() => { process.chdir(cwd); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

async function turnOn(settings = {}) {
  writeFileSync(join(root, "agent", "tbound.json"), JSON.stringify({ sessionRoot: join(root, "sessions"), ...settings }));
  const on = new Map<string, (event: object, ctx: object) => Promise<any>>(), ctx = { hasUI: false, mode: "print", ui: { notify() {} }, sessionManager: { getEntries: () => [], getBranch: () => [], getSessionId: () => "chat", getSessionFile: () => undefined }, isIdle: () => true, abort() {} };
  tools = new Map();
  tbound({
    appendEntry() {}, on: (name: string, f: never) => on.set(name, f), getFlag: () => undefined, registerFlag() {}, registerEntryRenderer() {},
    registerCommand: (_name: string, c: { handler: (args: string, ctx: object) => Promise<void> }) => { command = (args) => c.handler(args, ctx); },
    registerTool: (t: Tool) => tools.set(t.name, t), getActiveTools: () => active, setActiveTools: (t: string[]) => { active = t; },
    getAllTools: () => [...tools.keys()].map((name) => ({ name, sourceInfo: { path: own } })),
  } as never);
  active = [...tools.keys()];
  fire = (name, event = {}) => on.get(name)!(event, ctx);
  await fire("session_start");
  await command("on");
}
const use = async (name: string, params: object) => tools.get(name)!.execute("1", params);
const session = (part: "work" | "meta") => join(root, "sessions", readdirSync(join(root, "sessions"))[0]!, part, part === "work" ? "project" : "");

it("read, write and edit work on the copy, also with the real project's paths", async () => {
  await turnOn();
  writeFileSync(join(session("work"), "a.txt"), "copy");
  expect(JSON.stringify(await use("read", { path: join(project, "a.txt") }))).toContain("copy");
  await use("edit", { path: "a.txt", edits: [{ oldText: "copy", newText: "edited" }] });
  await use("write", { path: "new/b.txt", content: "b" });
  expect(readFileSync(join(session("work"), "a.txt"), "utf8")).toBe("edited");
  expect(readFileSync(join(session("work"), "new", "b.txt"), "utf8")).toBe("b");
  expect(readFileSync(join(project, "a.txt"), "utf8")).toBe("real");
  expect(existsSync(join(project, "new"))).toBe(false);
});

it("write and edit are tracked, so the last publish waits for them", async () => {
  await turnOn();
  const track = vi.spyOn(Session.prototype, "track");
  await use("write", { path: "b.txt", content: "b" });
  expect(track).toHaveBeenCalled();
  track.mockClear();
  await use("edit", { path: "b.txt", edits: [{ oldText: "b", newText: "c" }] });
  expect(track).toHaveBeenCalled();
  track.mockRestore();
});

it.skipIf(process.platform === "win32")("no path leads a tool out of the copy", async () => {
  await turnOn();
  writeFileSync(join(root, "secret"), "s");
  symlinkSync(root, join(session("work"), "out"));
  symlinkSync(join(root, "missing"), join(session("work"), "broken"));
  for (const path of [join(root, "secret"), "../secret", "out/secret", "out/new.txt", "broken"]) {
    await expect(use("write", { path, content: "x" }), path).rejects.toThrow(/outside the project|broken symlink/);
  }
  await expect(use("read", { path: "out/secret" })).rejects.toThrow(/outside the project/);
  await expect(use("read", { path: "/etc/shadow" })).rejects.toThrow(/outside the project/);
  expect(readFileSync(join(root, "secret"), "utf8")).toBe("s");
  expect(readdirSync(root).sort()).toEqual(["agent", "project", "secret", "sessions"]);
});

it("bash and ! commands run only in the sandbox, and only when the rules allow them", async () => {
  await turnOn();
  await use("bash", { command: "ls", timeout: 5 });
  await expect(use("bash", { command: "curl x" })).rejects.toThrow("tbound denied this command. network tools are blocked");
  const { operations } = await fire("user_bash", { command: "pwd" }), said: string[] = [], io = { onData: (c: Buffer) => said.push(String(c)) };
  expect(await operations.exec("pwd", project, io)).toEqual({ exitCode: 0 });
  expect(await operations.exec("curl x", project, io)).toEqual({ exitCode: 126 });
  expect(said.join("")).toContain("tbound denied this command");
  expect(box.ran).toEqual([["ls", 5000], ["pwd", undefined]]);
  const log = readFileSync(join(session("meta"), "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).event);
  expect(log.filter((e) => e.type === "command.executed")).toMatchObject([{ command: "ls", exitCode: 0 }, { command: "pwd", exitCode: 0 }]); // the lab counts these
  box.timedOut = true;
  await expect(use("bash", { command: "ls" })).rejects.toThrow(/timed out/i);
});

it("after a failed start every tool and ! refuses, instead of working on the real project", async () => {
  box.works = false;
  await turnOn();
  for (const [name, params] of [["bash", { command: "echo x > made" }], ["write", { path: "made", content: "x" }], ["edit", { path: "a.txt", edits: [{ oldText: "real", newText: "x" }] }], ["read", { path: "a.txt" }]] as const) {
    await expect(use(name, params), name).rejects.toThrow("tbound is not active: it could not start (no sandbox)");
  }
  expect(await fire("user_bash", { command: "ls" })).toMatchObject({ result: { exitCode: 1, output: expect.stringContaining("not active") } });
  expect(readdirSync(project)).toEqual(["a.txt"]);
  expect(readFileSync(join(project, "a.txt"), "utf8")).toBe("real");
});

it("a tool tbound does not govern stops the session before the run when the model can see it, and nothing is published", async () => {
  await turnOn();
  await use("write", { path: "b.txt", content: "b" });
  active = [...active, "web"];
  await fire("before_agent_start", { systemPromptOptions: { contextFiles: [] } });
  await expect(use("write", { path: "c.txt", content: "c" })).rejects.toThrow("a tool it does not govern is active: web");
  await command("off");
  expect(readdirSync(project)).toEqual(["a.txt"]);
});

it("the model is told the copy's paths in full mode, and nothing in check mode", async () => {
  const told = async () => {
    const systemPromptOptions = { cwd: project, contextFiles: [{ path: join(project, "AGENTS.md"), content: "x" }, { path: "/home/me/AGENTS.md", content: "y" }], sections: { other: "o" } };
    await fire("before_agent_start", { systemPromptOptions });
    return systemPromptOptions;
  };
  await turnOn();
  const work = session("work");
  expect(await told()).toEqual({ cwd: work, contextFiles: [{ path: join(work, "AGENTS.md"), content: "x" }, { path: "/home/me/AGENTS.md", content: "y" }], sections: { other: "o", tbound: DEFAULT_POLICY.promptNote } });
  await command("off");
  await turnOn({ mode: "check" });
  expect(await told()).toEqual({ cwd: project, contextFiles: [{ path: join(project, "AGENTS.md"), content: "x" }, { path: "/home/me/AGENTS.md", content: "y" }], sections: { other: "o" } });
});

it("tells the model which files a command lost in the hidden home folder or the real project, but never in a thesis run", async () => {
  const s = { policy: DEFAULT_POLICY, paths: { realProject: "/srv/app" } } as never;
  const seen = [`deny openat ${homedir()}/esc.txt`, `deny openat ${homedir()}/esc.txt`, "deny mkdir /srv/app/new", "deny openat /etc/x", "deny network-outbound list)", `deny openat ${homedir()}/a\x1b[2Jb`];
  if (process.platform !== "win32") {
    expect(lostHint(s, seen)).toBe(`tbound: commands cannot reach this folder, so nothing was saved or changed there: ${homedir()}/esc.txt, /srv/app/new, ${homedir()}/a␛[2Jb\n`);
  }
  expect(lostHint(s, ["deny openat /etc/x", "sandbox-error: no socket"])).toBe("");
  const { policy } = loadPolicy(["presets/thesis.json", "presets/tb-04.json"].map((f) => join(cwd, f)));
  expect(lostHint({ policy, paths: { realProject: "/srv/app" } } as never, ["deny mkdir /srv/app/new"])).toBe("");
  expect(lostHint(s, ["deny mkdir /srv/app/new"])).toContain("/srv/app/new");
});
