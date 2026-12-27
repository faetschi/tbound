// Pi adapter: wiring only. State lives in governor.ts, settings in tbound.json, logic in src/core.
// Keep this file under 80 lines.
import { join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isInside } from "../core/session.ts";
import { deniedCard } from "./cards.ts";
import { createGovernor } from "./governor.ts";
import { registerGovernedTools } from "./tools.ts";
import { lastCopy, setupUi, untold, wasOn } from "./ui.ts";

export default function tbound(pi: ExtensionAPI) {
  const realCwd = process.cwd();
  const governor = createGovernor(pi, realCwd);
  const ui = setupUi(pi, governor);
  let ranTool = false;

  pi.registerFlag("tbound-config", { description: "tbound presets, comma-separated, applied over ~/.pi/agent/tbound.json", type: "string" });
  registerGovernedTools(pi, realCwd, governor, (command, d) => ui.show(deniedCard(command, d)), ui.refresh);

  // Pi starts as plain Pi, unless the settings say autoStart (thesis and lab presets) or the user left tbound on.
  pi.on("session_start", async (event, ctx) => {
    if (governor.adopt()) return ui.stillOn(ctx);
    let autoStart = true; // settings that cannot be read may have asked for it
    try {
      autoStart = governor.readPolicy().policy.autoStart;
    } catch {
      // turnOn reads them again, reports why and blocks the tools
    }
    const wanted = wasOn(ctx), forked = event.reason === "fork";
    if (autoStart || (wanted && !forked)) return ui.turnOn(ctx);
    // tbound was off before this fork, but the copied chat ends before the user's "off". So record it here again.
    if (wanted) ui.card("still off.", { tone: "good", title: "Still off, plain Pi" }, { on: false });
    ui.refresh(ctx);
  });

  // While on, the model must only see the copy's path: the real one is hidden in the sandbox and looks
  // empty, which leads a model to rewrite files from scratch. Pi's documented way: edit the options in place.
  pi.on("before_agent_start", async (event, ctx) => {
    await governor.requireGoverned(pi.getActiveTools());
    const st = governor.state;
    // The chat still names the deleted copy, and a model that reuses such a path writes to nowhere.
    const copy = st.kind === "off" && lastCopy(ctx);
    if (copy) event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, tbound: `tbound is off. The project copy ${copy} no longer exists. Work in ${realCwd}.` };
    const full = st.kind === "on" && st.session.policy.mode === "full";
    const news = untold(ctx, full ? st.session.paths.workDir : undefined), result = news && { message: news };
    if (st.kind !== "on" || st.session.policy.mode !== "full") return result; // check mode works in the real project
    st.session.openRun = st.session.policy.publish === "each-run";
    const { workDir } = st.session.paths;
    const toCopy = (p: string) => (isInside(p, realCwd) ? join(workDir, relative(realCwd, p)) : p);
    const o = event.systemPromptOptions;
    o.cwd = workDir;
    o.contextFiles = o.contextFiles.map((f) => ({ ...f, path: toCopy(f.path) }));
    if (st.session.policy.promptNote) o.sections = { ...o.sections, tbound: st.session.policy.promptNote };
    return result;
  });

  pi.on("tool_execution_end", async (_event, ctx) => { ranTool = true; ui.refresh(ctx); });

  pi.on("agent_settled", async (event, ctx) => {
    const st = governor.state;
    if (st.kind !== "on" || st.session.policy.mode !== "full" || st.session.policy.publish !== "each-run") return;
    const changed = ranTool;
    ranTool = false;
    if (!event.aborted) return ui.publish(ctx, st.session);
    if (changed) ui.card("run stopped. Its changes are not in your project. They are published after the next finished run, or by /tbound off.",
      { tone: "wait", title: "Run stopped: its changes are not in your project yet", lines: ["They are published after the next finished run, or by /tbound off. If you quit Pi first, they wait until you open this chat again."] });
  });

  pi.on("session_shutdown", async (event, ctx) => {
    if (event.reason === "quit") return ui.quit(ctx);
    ui.leave(ctx);
    governor.keep();
  });
}
