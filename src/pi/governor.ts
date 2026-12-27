// tbound's on/off state inside one Pi process. Everything Pi-side (tools, prompt, footer, commands)
// reads this one value, so there is no second flag to keep in sync.
//
//   off ──/tbound on──▶ starting ──▶ on ──/tbound off──▶ stopping ──▶ off
//                          └──────▶ failed ──/tbound off──▶ off
//
// off:     Pi's own tools run as normal. tbound only shows a hint in the footer.
// on:      tools run on the copy, in the sandbox, through the decider; changes go through the gate.
// failed:  tbound was asked to govern and could not. Tools refuse (fail closed) until /tbound off.
// stopping: the last publish runs. Tools refuse, so nothing runs ungoverned and nothing changes the copy meanwhile.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadPolicy } from "../core/config.ts";
import { Session } from "../core/session.ts";
import type { KeepFor, Policy, PublishReport } from "../core/types.ts";

export type TboundState =
  | { kind: "off" }
  | { kind: "starting" }
  | { kind: "on"; session: Session; configFiles: string[]; toolsBefore: string[] }
  | { kind: "stopping"; session: Session; done: Promise<PublishReport> }
  | { kind: "failed"; reason: string };

// Config sources, later wins: ~/.pi/agent/tbound.json, then --tbound-config or TBOUND_CONFIG, a comma-separated
// list of presets (for example a thesis condition, then a benchmark family).
// Never a file inside the project: the governed project must not loosen its own rules.
export const configFiles = (pi: ExtensionAPI): string[] => {
  const extra = pi.getFlag("tbound-config") ?? process.env.TBOUND_CONFIG;
  const presets = typeof extra === "string" ? extra.split(",").map((p) => p.trim()).filter(Boolean) : [];
  return [join(getAgentDir(), "tbound.json"), ...presets];
};

// Changes that still wait when the user quits Pi. Not in the temp folder, which a restart of the machine (or the end of a
// container) empties, and in the home folder, so that commands cannot read it.
export const keptFolder = () => join(getAgentDir(), "tbound-kept");

// The file Pi reports as the source of every tool tbound registers.
const SELF = realpathSync(fileURLToPath(new URL("./extension.ts", import.meta.url)));
const isSelf = (path: string) => existsSync(path) && realpathSync(path) === SELF;

// /new, /resume, /fork and /reload load the extension again in the same Pi process. The state waits here in between, so
// the user's "on" (or a failed start that blocks the tools) survives, with the same copy and held-back changes.
const KEPT = Symbol.for("tbound.kept");
type Started = { session: Session; configFiles: string[] };
const store = globalThis as { [KEPT]?: { state: TboundState; starting?: Promise<Started> } };

export function createGovernor(pi: ExtensionAPI, realProject: string) {
  let state: TboundState = { kind: "off" }, starting: Promise<Started> | undefined;
  let replaced = false; // Pi loaded the next session, so this instance may not use Pi any more
  const failed = (err: unknown): TboundState => ({ kind: "failed", reason: err instanceof Error ? err.message : String(err) });

  // Loads the settings fresh on every start, so edits to tbound.json apply from the next /tbound on.
  // ~/.pi/agent/tbound.json is optional. A preset that was named must exist.
  const readPolicy = (): { policy: Policy; loaded: string[] } => {
    const files = configFiles(pi);
    const missing = files.slice(1).find((f) => !existsSync(f));
    if (missing) throw new Error(`preset not found: ${missing}`);
    return loadPolicy(files);
  };

  async function start(): Promise<TboundState> {
    if (state.kind === "on" || state.kind === "starting" || state.kind === "stopping") return state;
    state = { kind: "starting" };
    starting = begin();
    return finishStart();
  }

  // Also called by the instance that took over a running start. The replaced one gets "starting" back and does nothing.
  async function finishStart(): Promise<TboundState> {
    const result = await starting!.catch(failed);
    if (replaced) return state;
    state = "kind" in result ? result : govern({ kind: "on", ...result, toolsBefore: pi.getActiveTools() });
    return state;
  }

  // The fixed tool list: nothing ungoverned stays active.
  function govern(on: Extract<TboundState, { kind: "on" }>): TboundState {
    pi.setActiveTools(toolsOf(on.session.policy));
    return on;
  }

  async function begin(): Promise<Started> {
    const { policy, loaded } = readPolicy();
    const taken = takenTools(toolsOf(policy));
    if (taken) throw new Error(taken); // before the project is copied
    return { session: await Session.start({ realProject, policy }), configFiles: loaded };
  }

  // Check mode covers bash only, so no other tool may be active in it.
  const toolsOf = (policy: Policy) => (policy.mode === "check" ? ["bash"] : policy.tools);

  // Pi gives a tool name to the first extension that loaded, so a governed name may run someone else's code.
  function takenTools(governed: string[]): string | undefined {
    const taken = pi.getAllTools().filter((t) => governed.includes(t.name) && !isSelf(t.sourceInfo.path));
    if (taken.length) return `a governed tool is not tbound's own: ${taken.map((t) => `${t.name} (${t.sourceInfo.path})`).join(", ")}`;
  }

  // A tool tbound does not govern became visible or was called, or a governed name is no longer tbound's:
  // stop for good, publish nothing (fail closed).
  async function requireGoverned(tools: string[]): Promise<void> {
    if (state.kind !== "on") return;
    const { session } = state;
    const governed = toolsOf(session.policy);
    const others = tools.filter((t) => !governed.includes(t));
    const reason = others.length ? `a tool it does not govern is active: ${others.join(", ")}` : takenTools(governed);
    if (!reason) return;
    state = { kind: "failed", reason };
    await session.abort(reason, tools);
  }

  const keep = () => {
    replaced = true;
    if (state.kind !== "off") store[KEPT] = { state, starting };
  };

  // Takes over what keep() left. A start that is still copying the project stays "starting", so the tools refuse until
  // finishStart(). False: there was nothing.
  function adopt(): boolean {
    const kept = store[KEPT];
    delete store[KEPT];
    if (!kept) return false;
    ({ state, starting } = kept);
    if (state.kind === "on") {
      // After /reload the active tools are still tbound's own list, plus what the reload added.
      const governed = toolsOf(state.session.policy), added = pi.getActiveTools().filter((t) => !governed.includes(t));
      state = govern({ ...state, toolsBefore: [...new Set([...state.toolsBefore, ...added])] });
    }
    return true;
  }

  // Final publish, then Pi's own tools again. Idempotent: stopping twice is a no-op.
  // The state is "off" only after the publish. Before that, a tool call would run as plain Pi while the copy is
  // compared. `quit`: Pi ends, so the tools refuse until it is gone, and `keep` says for which chat to save what still waits.
  async function stop(quit?: { keep?: KeepFor }): Promise<PublishReport | undefined> {
    const was = state;
    if (was.kind === "stopping") return was.done; // a quit must not end Pi before that publish is done
    if (was.kind !== "on") {
      state = { kind: "off" };
      return undefined;
    }
    const { session } = was, done = session.finish(quit?.keep).catch(() => session.report);
    state = { kind: "stopping", session, done };
    pi.setActiveTools(was.toolsBefore); // the tool_call hook refuses every tool until the state is "off"
    return quit ? done : finishStop();
  }

  // Also called by the instance that took over while tbound was turning off. The replaced one stays "stopping".
  async function finishStop(): Promise<PublishReport | undefined> {
    if (state.kind !== "stopping") return undefined;
    const report = await state.done;
    if (!replaced) state = { kind: "off" };
    return report;
  }

  return { start, finishStart, stop, finishStop, keep, adopt, requireGoverned, readPolicy, files: () => configFiles(pi), get state() { return state; } };
}

export type Governor = ReturnType<typeof createGovernor>;
