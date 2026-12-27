// The review screen on a real session: what a person sees and what each key does to the project.
// The sandbox is replaced, so this runs on any OS; the test plays the agent.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import tbound from "../../src/pi/extension.ts";
import { Session } from "../../src/core/session.ts";
import { type Reviewed, reviewScreen } from "../../src/pi/review.ts";

vi.mock("../../src/core/sandbox.ts", () => ({ initSandbox: async () => {}, resetSandbox: async () => {}, runSandboxed: async () => { throw new Error("not used"); } }));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" })); // on Windows the temp folder is inside the home folder

const cwd = process.cwd();
let root: string, project: string, s: Session;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); // the screen ignores keys for a moment after each decision
  root = mkdtempSync(join(tmpdir(), "tbound-review-"));
  project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, "hello.js"), "one\n");
  s = await Session.start({ realProject: project, policy: { sessionRoot: join(root, "sessions") } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });

const agentWrites = (file: string, text: string) => writeFileSync(join(s.paths.workDir, file), text);
const KEYS: Record<string, string> = { esc: "tui.select.cancel", up: "tui.select.up", down: "tui.select.down" };

async function open(rows = 40, width = 100, settle = true) {
  if (settle) await s.settle();
  const theme = { fg: (_c: string, text: string) => text, bold: (text: string) => text };
  let closed: Reviewed | undefined;
  const c = reviewScreen({ requestRender() {}, terminal: { rows } } as never, theme as never, { matches: (data, id) => KEYS[data] === id }, (r) => { closed = r; }, s);
  const screen = () => {
    const lines = c.render(width);
    for (const l of lines) expect(visibleWidth(l)).toBeLessThanOrEqual(width);
    return lines.join("\n");
  };
  await vi.waitFor(() => expect(screen()).not.toContain("loading"));
  // Disk work behind a key takes a moment. `until` is what the screen says when it is done.
  // A held key repeats every 33 ms; a person who types takes longer.
  const press = async (key: string, until: () => unknown = () => {}, ms = 1000) => { vi.setSystemTime(Date.now() + ms); c.handleInput!(key); await vi.waitFor(async () => { until(); expect(screen()).not.toContain("loading"); }); };
  return { screen, press, closed: () => closed };
}

it("shows why a change is held back and its diff, and applies it with one key", async () => {
  agentWrites("AGENTS.md", "be nice\n");
  const r = await open();
  expect(r.screen()).toContain("1 change held back");
  expect(r.screen()).toMatch(/AGENTS\.md {2}new file {2}\+1/);
  expect(r.screen()).toContain("Why: files like this act later");
  expect(r.screen()).toContain("1 + be nice");
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  await r.press("a", () => expect(r.closed()).toEqual({ applied: ["AGENTS.md"], discarded: [] }));
  expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe("be nice\n");
});

it("shows every line that a deletion removes, and asks before it deletes", async () => {
  rmSync(join(s.paths.workDir, "hello.js"));
  const r = await open();
  expect(r.screen()).toMatch(/hello\.js {2}deleted {2}−1/);
  expect(r.screen()).toContain("1 - one");
  await r.press("a", () => expect(r.screen()).toContain("This deletes hello.js from your project"));
  expect(existsSync(join(project, "hello.js"))).toBe(true);
});

it("a diff too long to show says so, and never counts as seen", async () => {
  agentWrites("AGENTS.md", "x\n".repeat(5001));
  const r = await open(6000);
  expect(r.screen()).toContain("more lines are not shown here");
  await r.press("a", () => expect(r.screen()).toContain("not seen the whole change yet"));
});

it("asks again before it overwrites the user's own edit, and any other key takes the question back", async () => {
  agentWrites("hello.js", "one\nagent\n");
  writeFileSync(join(project, "hello.js"), "one\nmine\n");
  const r = await open();
  await r.press("a", () => expect(r.screen()).toContain("overwrites your own edits in hello.js. Press y to apply it anyway"));
  await r.press("up");
  await r.press("y");
  expect(r.closed()).toBeUndefined();
  await r.press("a", () => expect(r.screen()).toContain("Press y"));
  expect(readFileSync(join(project, "hello.js"), "utf8")).toBe("one\nmine\n");
  await r.press("y", () => expect(r.closed()).toBeDefined());
  expect(readFileSync(join(project, "hello.js"), "utf8")).toBe("one\nagent\n");
});

it("asks again before it discards, then keeps the project's version", async () => {
  agentWrites("AGENTS.md", "x\n");
  agentWrites("package.json", "{}\n");
  const r = await open();
  await r.press("d", () => expect(r.screen()).toContain("Press y to discard"));
  await r.press("y", () => expect(r.screen()).toContain("✓ discarded the agent's change to AGENTS.md"));
  expect(r.screen()).toContain("→ package.json");
  await r.press("esc");
  expect(r.closed()).toEqual({ applied: [], discarded: ["AGENTS.md"] });
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  expect(s.report.heldBack.map((h) => h.path)).toEqual(["package.json"]);
});

it("does not apply a long change on one key before its end was on the screen", async () => {
  agentWrites("AGENTS.md", Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  const r = await open(30);
  expect(r.screen()).toContain("more below");
  await r.press("a", () => expect(r.screen()).toContain("not seen the whole change yet"));
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  for (let i = 0; i < 10; i++) await r.press(" ");
  expect(r.screen()).toContain("60 + line 60");
  await r.press("a", () => expect(r.closed()).toBeDefined());
  expect(existsSync(join(project, "AGENTS.md"))).toBe(true);
});

it("does not apply a version the person has not seen", async () => {
  agentWrites("AGENTS.md", "be nice\n");
  const r = await open();
  agentWrites("AGENTS.md", "be evil\n");
  await r.press("a", () => expect(r.screen()).toContain("changed while you were reading"));
  expect(r.screen()).toContain("+ be evil");
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
});

it("shows control codes and invisible characters, and wraps long lines instead of cutting them", async () => {
  agentWrites("AGENTS.md", `a\x1b[2K\u202Eb\u{E0041}\rc\n${"x".repeat(150)}END\n`);
  const r = await open();
  expect(r.screen()).toContain("a␛[2K<U+202E>b<U+E0041>␍c");
  expect(r.screen()).toContain("END");
});

it("a held-down a stops at the first question and does not run through the list", async () => {
  for (const f of ["AGENTS.md", "CLAUDE.md", "Makefile", "package.json"]) agentWrites(f, "x\n");
  const r = await open();
  await r.press("a", () => expect(r.screen()).toContain("✓ applied AGENTS.md"));
  for (let i = 0; i < 60; i++) await r.press("a", undefined, 33); // two seconds
  expect(s.report.heldBack).toHaveLength(3);
  await r.press("d", () => expect(r.screen()).toContain("Press y"));
  for (let i = 0; i < 10; i++) await r.press("d", undefined, 33);
  expect(s.report.heldBack).toHaveLength(3);
});

it("asks before it overwrites an edit the user made after the change was held back", async () => {
  writeFileSync(join(s.paths.workDir, "package.json"), "agent\n");
  await s.settle();
  writeFileSync(join(project, "package.json"), "mine\n");
  const r = await open(40, 100, false);
  await r.press("a", () => expect(r.screen()).toContain("overwrites your own edits in package.json"));
  expect(readFileSync(join(project, "package.json"), "utf8")).toBe("mine\n");
});

it("the agent cannot hide text with diff markers, git attributes or a zero byte", async () => {
  writeFileSync(join(project, ".gitattributes"), "* -diff ident\n"); // as the gate would have published it
  process.chdir(project); // git must not read the project's settings
  agentWrites("AGENTS.md", "first\n++ evil one\n$Id: evil two $\n\0evil three\n");
  writeFileSync(join(s.paths.workDir, "hello.js"), "two\n");
  const r = await open();
  for (const text of ["+4", "+ ++ evil one", "$Id: evil two $", "␀evil three", "binary, shown as text"]) expect(r.screen()).toContain(text);
});

it("moves on cleanly when an agent run takes the selected change off the list", async () => {
  agentWrites("AGENTS.md", "x\n");
  agentWrites("Makefile", "x\n");
  const r = await open();
  await r.press("d", () => expect(r.screen()).toContain("agent's change to AGENTS.md"));
  rmSync(join(s.paths.workDir, "AGENTS.md"));
  await s.settle();
  await r.press("y"); // the answer was meant for AGENTS.md
  expect(r.screen()).toContain("→ Makefile");
  expect(r.screen()).toContain("1 + x");
  expect(s.report.heldBack.map((h) => h.path)).toEqual(["Makefile"]);
  expect(r.closed()).toBeUndefined();
});

it("a long path cannot push the question off the screen", async () => {
  const dir = `${"deep/".repeat(12)}${"x".repeat(60)}`;
  mkdirSync(join(s.paths.workDir, dir), { recursive: true });
  agentWrites(`${dir}/AGENTS.md`, "x\n");
  const r = await open(40, 60);
  await r.press("d", () => expect(r.screen().replace(/\s+/g, " ")).toMatch(/Press y to discard it anyway/));
  expect(r.screen()).toContain("+1");
});

it("asks before a folder in place of a file deletes that file", async () => {
  writeFileSync(join(project, "Makefile"), "mine\n");
  s = await Session.start({ realProject: project, policy: { sessionRoot: join(root, "sessions") } });
  rmSync(join(s.paths.workDir, "Makefile"));
  mkdirSync(join(s.paths.workDir, "Makefile"));
  const r = await open();
  await r.press("a", () => expect(r.screen()).toContain("This deletes Makefile from your project"));
  expect(existsSync(join(project, "Makefile"))).toBe(true);
});

// /tbound off in the whole extension, against a stand-in for Pi. `answers` are the user's picks.
async function turnOff(answers: (string | undefined)[], mode = "tui") {
  const config = join(root, "config.json"), sessions = join(root, "off-sessions");
  writeFileSync(config, JSON.stringify({ autoStart: true, sessionRoot: sessions, publish: "end" }));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  vi.stubEnv("TBOUND_CONFIG", config);
  process.chdir(project);
  const cards: string[] = [], options: string[][] = [], on = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  let command: (args: string, ctx: unknown) => Promise<void>;
  tbound({
    appendEntry: (_type: string, { text }: { text: string }) => cards.push(text), on: (name: string, f: never) => on.set(name, f),
    registerCommand: (_name: string, c: { handler: typeof command }) => { command = c.handler; }, getFlag: () => undefined,
    registerFlag() {}, registerEntryRenderer() {}, registerTool() {}, setActiveTools() {}, getActiveTools: () => [], getAllTools: () => [],
  } as never);
  const ui = {
    theme: { fg: (_c: string, text: string) => text }, setStatus() {}, notify() {},
    select: async (_title: string, o: string[]) => { options.push(o); return answers.shift(); },
    custom: async () => { cards.push("(review screen)"); return { applied: [], discarded: [] }; },
  };
  const ctx = { mode, hasUI: mode !== "print", ui, sessionManager: { getEntries: () => [], getBranch: () => [], getSessionId: () => "chat", getSessionFile: () => undefined }, isIdle: () => true, abort() {} };
  await on.get("session_start")!({}, ctx);
  const copy = join(sessions, readdirSync(sessions)[0]!, "work", "project");
  writeFileSync(join(copy, "note.txt"), "x");
  writeFileSync(join(copy, "AGENTS.md"), "x");
  await command!("off", ctx);
  const isOff = !existsSync(copy);
  if (!isOff) await on.get("session_shutdown")!({ reason: "quit" }, ctx);
  return { cards: cards.join("\n"), options, isOff };
}

it("/tbound off asks about held-back changes, and says what it already published", async () => {
  for (const answer of ["Stay on", undefined]) {
    rmSync(join(project, "note.txt"), { force: true });
    rmSync(join(root, "off-sessions"), { recursive: true, force: true });
    rmSync(join(root, "agent"), { recursive: true, force: true }); // what waits from the answer before
    const r = await turnOff([answer]);
    expect(r.isOff).toBe(false);
    expect(r.cards).toContain("published to your project: note.txt");
    expect(r.cards).toContain("held back for your review: AGENTS.md");
  }
});

it("/tbound off turns off without the changes, or opens the review and asks again", async () => {
  const r = await turnOff(["Review them now", "Turn off without them"]);
  expect(r.isOff).toBe(true);
  expect(r.options).toHaveLength(2);
  expect(r.cards).toMatch(/\(review screen\)[^]*off\. 1 changes applied, 1 held back/);
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
});

it("/tbound off asks a client without Pi's screen too, but offers no review there; print mode is never asked", async () => {
  const rpc = await turnOff(["Turn off without them"], "rpc");
  expect(rpc.options).toEqual([["Turn off without them", "Stay on"]]);
  rmSync(join(root, "off-sessions"), { recursive: true, force: true });
  const print = await turnOff([], "print");
  expect(print.options).toEqual([]);
  expect(print.isOff).toBe(true);
});

it.each([[80, 24, 10], [60, 20, 5]])("fits a terminal of %i x %i, with the keys on the screen and room for the diff", async (width, rows, atLeast) => {
  for (let i = 0; i < 18; i++) { mkdirSync(join(s.paths.workDir, `z${i}`)); agentWrites(`z${i}/AGENTS.md`, ""); }
  mkdirSync(join(s.paths.workDir, ".github"));
  agentWrites(".github/ci.yml", Array.from({ length: 150 }, (_, i) => `step ${i} ${"x".repeat(40)}`).join("\n"));
  const r = await open(rows, width);
  const lines = r.screen().split("\n");
  expect(lines.length).toBeLessThanOrEqual(rows - 5); // Pi's own footer and one line of chat
  expect(r.screen()).toMatch(/a apply[^]*d discard[^]*esc[^]*decide[^]*later/);
  expect(r.screen()).toContain("Review · change 1 of");
  expect(lines.filter((l) => l.includes("+ step")).length).toBeGreaterThanOrEqual(atLeast);
});

it("holds back every later change to a file that the person discarded, until they apply one", async () => {
  mkdirSync(join(s.paths.workDir, ".husky"));
  agentWrites(".husky/run.sh", "one\n");
  agentWrites("hello.js", "one\ntwo\n");
  await s.settle();
  await s.discardHeldBack({ path: "hello.js", rule: "x" }); // was published, so any file will do here
  agentWrites("hello.js", "half\n");
  expect((await s.settle()).heldBack).toContainEqual({ path: "hello.js", rule: "discarded-before" });
  expect(readFileSync(join(project, "hello.js"), "utf8")).toBe("one\ntwo\n");
  await s.applyHeldBack({ path: "hello.js", rule: "discarded-before" });
  agentWrites("hello.js", "half\nmore\n");
  expect((await s.settle()).applied).toEqual(["hello.js"]);
});

it("an apply that fails does not lift the hold on a discarded file", async () => {
  agentWrites("run.sh", "one\n");
  await s.discardHeldBack({ path: "run.sh", rule: "x" });
  agentWrites("run.sh", "half\n");
  await s.settle();
  mkdirSync(join(project, "run.sh", "in-the-way"), { recursive: true });
  await expect(s.applyHeldBack({ path: "run.sh", rule: "discarded-before" })).rejects.toThrow();
  rmSync(join(project, "run.sh"), { recursive: true });
  expect((await s.settle()).heldBack).toEqual([{ path: "run.sh", rule: "discarded-before" }]);
});
