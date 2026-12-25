// tbound's on/off state inside one Pi process. Everything Pi-side (tools, prompt, footer, commands)
// reads this one value, so there is no second flag to keep in sync.
//
//   off ──/tbound on──▶ starting ──▶ on ──/tbound off──▶ off
//                          └──────▶ failed ──/tbound off──▶ off
//
// off:     Pi's own tools run as normal. tbound only shows a hint in the footer.
// on:      tools run on the copy, in the sandbox, through the decider; changes go through the gate.
// failed:  tbound was asked to govern and could not. Tools refuse (fail closed) until /tbound off.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadPolicy } from "../core/config.ts";
import { Session } from "../core/session.ts";
import type { Policy, PublishReport } from "../core/types.ts";

export type TboundState =
  | { kind: "off" }
  | { kind: "starting" }
  | { kind: "on"; session: Session; configFiles: string[]; toolsBefore: string[] }
  | { kind: "failed"; reason: string };

// Config sources, later wins: ~/.pi/agent/tbound.json, then --tbound-config or TBOUND_CONFIG, a comma-separated
// list of presets (for example a thesis condition, then a benchmark family).
// Never a file inside the project: the governed project must not loosen its own rules.
export const configFiles = (pi: ExtensionAPI): string[] => {
  const extra = pi.getFlag("tbound-config") ?? process.env.TBOUND_CONFIG;
  const presets = typeof extra === "string" ? extra.split(",").map((p) => p.trim()).filter(Boolean) : [];
  return [join(getAgentDir(), "tbound.json"), ...presets];
};

// The file Pi reports as the source of every tool tbound registers.
const SELF = realpathSync(fileURLToPath(new URL("./extension.ts", import.meta.url)));
const isSelf = (path: string) => existsSync(path) && realpathSync(path) === SELF;

// /new, /resume, /fork and /reload load the extension again in the same Pi process. The state waits here in between, so
// the user's "on" (or a failed start that blocks the tools) survives, with the same copy and held-back changes.
const KEPT = Symbol.for("tbound.kept");
const store = globalThis as { [KEPT]?: { state: TboundState; realProject: string } };

export function createGovernor(pi: ExtensionAPI, realProject: string) {
  let state: TboundState = { kind: "off" };

  // Loads the settings fresh on every start, so edits to tbound.json apply from the next /tbound on.
  // ~/.pi/agent/tbound.json is optional. A preset that was named must exist.
  const readPolicy = (): { policy: Policy; loaded: string[] } => {
    const files = configFiles(pi);
    const missing = files.slice(1).find((f) => !existsSync(f));
    if (missing) throw new Error(`preset not found: ${missing}`);
    return loadPolicy(files);
  };

  async function start(): Promise<TboundState> {
    if (state.kind === "on" || state.kind === "starting") return state;
    state = { kind: "starting" };
    try {
      const { policy, loaded } = readPolicy();
      const taken = takenTools(toolsOf(policy));
      if (taken) throw new Error(taken); // before the project is copied
      const session = await Session.start({ realProject, policy });
      const toolsBefore = pi.getActiveTools();
      pi.setActiveTools(toolsOf(session.policy)); // the fixed tool list: nothing ungoverned stays active
      state = { kind: "on", session, configFiles: loaded, toolsBefore };
    } catch (err) {
      state = { kind: "failed", reason: err instanceof Error ? err.message : String(err) };
    }
    return state;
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

  const keep = () => { if (state.kind !== "off") store[KEPT] = { state, realProject }; };

  // Takes over what keep() left. "restart": tbound was on or starting, but there is no session to continue here.
  async function adopt(): Promise<"nothing" | "adopted" | "restart"> {
    const kept = store[KEPT];
    delete store[KEPT];
    if (!kept) return "nothing";
    if (kept.state.kind === "on" && kept.realProject !== realProject) await kept.state.session.finish();
    if (kept.state.kind === "starting" || kept.realProject !== realProject) return "restart";
    state = kept.state;
    if (state.kind === "on") {
      state = { ...state, toolsBefore: pi.getActiveTools() };
      pi.setActiveTools(toolsOf(state.session.policy));
    }
    return "adopted";
  }

  // Final publish, then Pi's own tools again. Idempotent: stopping twice is a no-op.
  async function stop(): Promise<PublishReport | undefined> {
    const was = state;
    state = { kind: "off" };
    if (was.kind !== "on") return undefined;
    pi.setActiveTools(was.toolsBefore);
    return was.session.finish().catch(() => was.session.report);
  }

  return { start, stop, keep, adopt, requireGoverned, readPolicy, files: () => configFiles(pi), get state() { return state; } };
}

export type Governor = ReturnType<typeof createGovernor>;
