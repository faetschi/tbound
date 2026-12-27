// Pi's built-in bash, read, write and edit, re-registered so that while tbound is on they act on the copy.
// Same pattern as Pi's examples/extensions/ssh.ts: keep the tool's schema, swap its operations.
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import {
  createBashTool, createEditTool, createReadTool, createWriteTool,
  type BashOperations, type EditOperations, type ExtensionAPI, type ReadOperations, type WriteOperations,
} from "@earendil-works/pi-coding-agent";
import type { Session } from "../core/session.ts";
import type { Denial } from "../core/types.ts";
import type { Governor, TboundState } from "./governor.ts";
import type { setupUi } from "./ui.ts";

// One style for every decider and both modes.
export const denialText = (d: Denial) => `tbound denied this command. ${d.reason}`;

// For the tool, a denial is thrown: the model then reads the same bare text as from the hook in check mode.
const bashOps = (s: Session, onDenied: (command: string, d: Denial) => void, denialAs: "error" | "output"): BashOperations => ({
  exec: async (command, _cwd, { onData, signal, timeout }) => {
    const r = await s.exec(command, { signal, onData, timeoutMs: timeout === undefined ? undefined : timeout * 1000 }); // Pi's timeout is in seconds
    if (r.denied) {
      onDenied(command, r.decision);
      if (denialAs === "error") throw new Error(denialText(r.decision));
      onData(Buffer.from(`${denialText(r.decision)}\n`));
      return { exitCode: 126 };
    }
    if (r.timedOut) throw new Error(`timeout:${timeout ?? s.policy.commandTimeoutMs / 1000}`); // Pi's own timeout format
    return { exitCode: r.exitCode };
  },
});

const readOps = (s: Session): ReadOperations => ({
  readFile: (p) => readFile(s.toWork(p)),
  access: (p) => access(s.toWork(p)),
});

const writeOps = (s: Session): WriteOperations => ({
  writeFile: (p, content) => s.track(() => writeFile(s.toWork(p), content)),
  mkdir: async (dir) => { await s.track(() => mkdir(s.toWork(dir), { recursive: true })); },
});

const editOps = (s: Session): EditOperations => ({
  readFile: (p) => readFile(s.toWork(p)),
  writeFile: (p, content) => s.track(() => writeFile(s.toWork(p), content)),
  access: (p) => access(s.toWork(p)),
});

// off: Pi's own thing runs. on: the governed one. starting/failed/stopping: refuse, never run ungoverned by surprise.
// Tools and the user's "!" shell commands share this one rule.
const refusal = (st: Exclude<TboundState, { kind: "on" | "off" }>): string => st.kind === "stopping"
  ? "tbound is turning off and publishes the last changes. Nothing runs until it is done."
  : `tbound is not active: ${st.kind === "failed" ? `it could not start (${st.reason})` : "it is still starting"}. Fix it, or run /tbound off to use Pi without tbound.`;

// Tools are created with Pi's real folder, so relative and real absolute paths resolve as the model expects.
// While on, the operations map every path into the copy.
export function registerGovernedTools(pi: ExtensionAPI, cwd: string, governor: Governor, onDenied: (command: string, d: Denial) => void, refresh: ReturnType<typeof setupUi>["refresh"]): void {
  const route = <T>(local: T, governed: (s: Session) => T): T => {
    const st = governor.state;
    if (st.kind === "off") return local;
    if (st.kind === "on") return st.session.policy.mode === "check" ? local : governed(st.session); // check mode: the hook below already asked
    throw new Error(refusal(st));
  };
  const bash = createBashTool(cwd), read = createReadTool(cwd), write = createWriteTool(cwd), edit = createEditTool(cwd);
  pi.registerTool({ ...bash, execute: (id, p, sig, up) => route(bash, (s) => createBashTool(cwd, { operations: bashOps(s, onDenied, "error") })).execute(id, p, sig, up) });
  pi.registerTool({ ...read, execute: (id, p, sig, up) => route(read, (s) => createReadTool(cwd, { operations: readOps(s) })).execute(id, p, sig, up) });
  pi.registerTool({ ...write, execute: (id, p, sig, up) => route(write, (s) => createWriteTool(cwd, { operations: writeOps(s) })).execute(id, p, sig, up) });
  pi.registerTool({ ...edit, execute: (id, p, sig, up) => route(edit, (s) => createEditTool(cwd, { operations: editOps(s) })).execute(id, p, sig, up) });

  // Runs before every tool call, also of tools tbound did not register.
  pi.on("tool_call", async (event) => {
    await governor.requireGoverned([event.toolName]);
    const st = governor.state;
    if (st.kind === "off") return undefined;
    if (st.kind !== "on") return { block: true, reason: refusal(st) };
    if (st.session.policy.mode !== "check") return undefined; // full mode checks inside the tool
    const command = "command" in event.input ? String(event.input.command) : "";
    const d = await st.session.check(command);
    if (d.allow) return undefined;
    onDenied(command, d);
    return { block: true, reason: denialText(d) };
  });

  // The user's own "!command" is a separate Pi path (the user_bash event, not a tool call). While tbound is on it
  // goes through the same session: rules, sandbox and copy. A "!" command never writes to the real project directly.
  pi.on("user_bash", async (event, ctx) => {
    const st = governor.state;
    const counted = () => { try { refresh(ctx); } catch { /* the user went to another chat meanwhile, which has its own footer */ } };
    const answer = (output: string, exitCode: number) => ({ result: { output: `${output}\n`, exitCode, cancelled: false, truncated: false } });
    if (st.kind === "off") return undefined;
    if (st.kind !== "on") return answer(refusal(st), 1);
    if (st.session.policy.mode === "full") {
      const { exec } = bashOps(st.session, onDenied, "output");
      return { operations: { exec: (...args) => exec(...args).finally(counted) } };
    }
    const d = await st.session.check(event.command);
    counted();
    if (d.allow) return undefined; // runs as in plain Pi
    onDenied(event.command, d);
    return answer(denialText(d), 126);
  });
}
