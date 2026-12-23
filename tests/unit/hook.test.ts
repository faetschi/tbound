// The Pi side of check mode and of the "no other tool" rule, against a stand-in for Pi's extension API.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
    registerTool: () => {}, on: (name: string, f: any) => { handlers[name] = f; },
  };
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent")); // not the author's own settings
  const governor = createGovernor(pi, project), denied: string[] = [];
  registerGovernedTools(pi, project, governor, (_command, d) => denied.push(d.ruleId));
  await governor.start();
  const audit = () => readFileSync(join(root, "sessions", readdirSync(join(root, "sessions"))[0]!, "meta", "audit.jsonl"), "utf8");
  return { governor, denied, audit, active: () => active, call: (toolName: string, input = {}) => handlers.tool_call!({ toolName, input }), bang: (command: string) => handlers.user_bash!({ command }) };
}

it("check mode leaves only bash active, blocks a denied command and lets the rest run in Pi's own bash", async () => {
  const t = await start();
  expect(t.governor.state.kind).toBe("on");
  expect(t.active()).toEqual(["bash"]);
  expect(await t.call("bash", { command: "ls" })).toBeUndefined();
  expect(await t.call("bash", { command: "curl x" })).toMatchObject({ block: true, reason: "tbound denied this command. network tools are blocked: there is no network in this session" });
  expect(await t.bang("ls")).toBeUndefined();
  expect(await t.bang("curl x")).toMatchObject({ result: { exitCode: 126 } });
  expect(t.denied).toEqual(["network-tool", "network-tool"]);
});

it("a tool tbound does not govern stops the session, and then nothing runs", async () => {
  const t = await start();
  expect(await t.call("write", { path: "a" })).toMatchObject({ block: true });
  expect(t.governor.state).toMatchObject({ kind: "failed", reason: expect.stringContaining("write") });
  expect(await t.call("bash", { command: "ls" })).toMatchObject({ block: true });
  expect(t.audit()).toContain('"session.aborted"');
});
