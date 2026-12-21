// Pi's built-in bash, read, write and edit, re-registered so they act on the project copy.
// Same pattern as Pi's examples/extensions/ssh.ts: keep the tool's schema, swap its operations.
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import {
  createBashTool, createEditTool, createReadTool, createWriteTool,
  type BashOperations, type EditOperations, type ExtensionAPI, type ReadOperations, type WriteOperations,
} from "@earendil-works/pi-coding-agent";
import type { Session } from "../core/session.ts";
import type { Decision } from "../core/types.ts";

export type GetSession = () => Session | undefined;

// Fail closed: with no session, every governed tool refuses instead of touching the real project.
const need = (get: GetSession, whyOff: () => string): Session => {
  const s = get();
  if (!s) throw new Error(`tbound is not active: ${whyOff()}. Fix it and restart Pi, or start Pi without the tbound extension.`);
  return s;
};

const bashOps = (s: Session, onDenied: (command: string, d: Decision) => void): BashOperations => ({
  exec: async (command, _cwd, { onData, signal, timeout }) => {
    const r = await s.exec(command, { signal, onData, timeoutMs: timeout === undefined ? undefined : timeout * 1000 }); // Pi's timeout is in seconds
    if (r.denied) {
      onDenied(command, r.decision);
      onData(Buffer.from(`tbound denied this command (${r.decision.ruleId ?? r.decision.decider}): ${r.decision.reason}\n`));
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
  writeFile: (p, content) => writeFile(s.toWork(p), content),
  mkdir: async (dir) => { await mkdir(s.toWork(dir), { recursive: true }); },
});

const editOps = (s: Session): EditOperations => ({
  readFile: (p) => readFile(s.toWork(p)),
  writeFile: (p, content) => writeFile(s.toWork(p), content),
  access: (p) => access(s.toWork(p)),
});

// Tools are created with Pi's real folder, so relative and real absolute paths resolve as the model expects.
// The operations then map every path into the copy. The user's own "!" shell commands are not touched.
export function registerGovernedTools(pi: ExtensionAPI, cwd: string, get: GetSession, whyOff: () => string, onDenied: (command: string, d: Decision) => void): void {
  const bash = createBashTool(cwd), read = createReadTool(cwd), write = createWriteTool(cwd), edit = createEditTool(cwd);
  pi.registerTool({ ...bash, execute: (id, params, signal, onUpdate) => createBashTool(cwd, { operations: bashOps(need(get, whyOff), onDenied) }).execute(id, params, signal, onUpdate) });
  pi.registerTool({ ...read, execute: (id, params, signal, onUpdate) => createReadTool(cwd, { operations: readOps(need(get, whyOff)) }).execute(id, params, signal, onUpdate) });
  pi.registerTool({ ...write, execute: (id, params, signal, onUpdate) => createWriteTool(cwd, { operations: writeOps(need(get, whyOff)) }).execute(id, params, signal, onUpdate) });
  pi.registerTool({ ...edit, execute: (id, params, signal, onUpdate) => createEditTool(cwd, { operations: editOps(need(get, whyOff)) }).execute(id, params, signal, onUpdate) });
}
