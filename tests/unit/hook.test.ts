// The Pi side of check mode and of the "no other tool" rule, against a stand-in for Pi's extension API.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import tbound from "../../src/pi/extension.ts";
import { createGovernor } from "../../src/pi/governor.ts";
import { registerGovernedTools } from "../../src/pi/tools.ts";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "tbound-hook-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function start() {
  const project = join(root, "project"), config = join(root, "check.json");
  (await import("node:fs")).mkdirSync(project);
  writeFileSync(config, JSON.stringify({ mode: "check", sessionRoot: join(root, "sessions") }));
  const handlers: Record<string, (event: any) => Promise<any>> = {};
  let active = ["read", "bash", "edit", "write"];
  const pi: any = {
    getFlag: () => config, getActiveTools: () => active, setActiveTools: (t: string[]) => { active = t; },
    getAllTools: () => [], registerTool: () => {}, on: (name: string, f: any) => { handlers[name] = f; },
  };
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent")); // not the author's own settings
  const governor = createGovernor(pi, project), denied: string[] = [];
  let refreshed = 0;
  registerGovernedTools(pi, project, governor, (_command, d) => denied.push(d.ruleId), () => { refreshed++; });
  await governor.start();
  const audit = () => readFileSync(join(root, "sessions", readdirSync(join(root, "sessions"))[0]!, "meta", "audit.jsonl"), "utf8");
  return { governor, denied, refreshed: () => refreshed, audit, active: () => active, call: (toolName: string, input = {}) => handlers.tool_call!({ toolName, input }), bang: (command: string) => handlers.user_bash!({ command }) };
}

it("check mode leaves only bash active, blocks a denied command and lets the rest run in Pi's own bash", async () => {
  const t = await start();
  expect(t.governor.state.kind).toBe("on");
  expect(t.active()).toEqual(["bash"]);
  expect(await t.call("bash", { command: "ls" })).toBeUndefined();
  expect(await t.call("bash", { command: "curl x" })).toMatchObject({ block: true, reason: "tbound denied this command. network tools are blocked: there is no network in this session" });
  expect(await t.bang("ls")).toBeUndefined();
  expect(await t.bang("curl x")).toMatchObject({ result: { exitCode: 126 } });
  expect(t.refreshed()).toBe(2); // the footer counts both at once
  expect(t.denied).toEqual(["network-tool", "network-tool"]);
});

it("a tool tbound does not govern stops the session, and then nothing runs", async () => {
  const t = await start();
  expect(await t.call("write", { path: "a" })).toMatchObject({ block: true });
  expect(t.governor.state).toMatchObject({ kind: "failed", reason: expect.stringContaining("write") });
  expect(await t.call("bash", { command: "ls" })).toMatchObject({ block: true });
  expect(t.audit()).toContain('"session.aborted"');
});

// The whole extension, as Pi loads it: what a tool call meets right after session start.
async function launch(flag?: string, userSettings?: string) {
  const fs = await import("node:fs");
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  vi.stubEnv("TBOUND_CONFIG", "");
  if (userSettings !== undefined) {
    fs.mkdirSync(join(root, "agent"));
    writeFileSync(join(root, "agent", "tbound.json"), userSettings);
  }
  const handlers: Record<string, (event: any, ctx?: any) => Promise<any>> = {}, cards: string[] = [];
  const pi: any = {
    getFlag: () => flag, getActiveTools: () => ["read", "bash", "edit", "write"], setActiveTools: () => {},
    getAllTools: () => [], registerTool: () => {}, registerFlag: () => {}, registerCommand: () => {}, registerEntryRenderer: () => {},
    appendEntry: (_type: string, data: { text: string }) => cards.push(data.text), on: (name: string, f: any) => { handlers[name] = f; },
  };
  tbound(pi);
  await handlers.session_start!({}, { hasUI: false, sessionManager: { getEntries: () => [], getBranch: () => [], getSessionId: () => "chat", getSessionFile: () => undefined } });
  return { cards: cards.join("\n"), bash: () => handlers.tool_call!({ toolName: "bash", input: { command: "ls" } }) };
}

it("a named preset that does not exist blocks the tools from the start", async () => {
  const t = await launch(join(root, "typo.json"));
  expect(t.cards).toContain("preset not found");
  expect(await t.bash()).toMatchObject({ block: true });
});

it("settings that cannot be read block the tools from the start", async () => {
  const t = await launch(undefined, "{ not json");
  expect(t.cards).toContain("tbound.json");
  expect(await t.bash()).toMatchObject({ block: true });
});

it("without any settings file Pi starts as plain Pi", async () => {
  const t = await launch();
  expect(t.cards).toBe("");
  expect(await t.bash()).toBeUndefined();
});
