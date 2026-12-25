// Pi adapter: wiring only. State lives in governor.ts, settings in tbound.json, logic in src/core.
// Keep this file under 80 lines.
import { join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isInside } from "../core/session.ts";
import { count, deniedCard, visible } from "./cards.ts";
import { createGovernor } from "./governor.ts";
import { registerGovernedTools } from "./tools.ts";
import { setupUi, wasOn } from "./ui.ts";

export default function tbound(pi: ExtensionAPI) {
  const realCwd = process.cwd();
  const governor = createGovernor(pi, realCwd);
  const ui = setupUi(pi, governor);
  let oldCopy = "", ranTool = false;

  pi.registerFlag("tbound-config", { description: "tbound presets, comma-separated, applied over ~/.pi/agent/tbound.json", type: "string" });
  registerGovernedTools(pi, realCwd, governor, (command, d) => ui.show(deniedCard(command, d)));

  // Pi starts as plain Pi, unless the settings say autoStart (thesis and lab presets) or the user left tbound on.
  pi.on("session_start", async (_event, ctx) => {
    const kept = await governor.adopt();
    if (kept === "adopted") return ui.stillOn(ctx);
    let autoStart = true; // settings that cannot be read may have asked for it
    try {
      autoStart = governor.readPolicy().policy.autoStart;
    } catch {
      // turnOn reads them again, reports why and blocks the tools
    }
    if (autoStart || kept === "restart" || wasOn(ctx)) await ui.turnOn(ctx);
    else ui.refresh(ctx);
  });

  // While on, the model must only see the copy's path: the real one is hidden in the sandbox and looks
  // empty, which leads a model to rewrite files from scratch. Pi's documented way: edit the options in place.
  pi.on("before_agent_start", async (event) => {
    await governor.requireGoverned(pi.getActiveTools());
    const st = governor.state;
    // The chat still names the deleted copy, and a model that reuses such a path writes to nowhere.
    if (st.kind === "off" && oldCopy) event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, tbound: `tbound is off. The project copy ${oldCopy} no longer exists. Work in ${realCwd}.` };
    if (st.kind !== "on" || st.session.policy.mode !== "full") return; // check mode works in the real project
    const { workDir } = st.session.paths;
    oldCopy = workDir;
    const toCopy = (p: string) => (isInside(p, realCwd) ? join(workDir, relative(realCwd, p)) : p);
    const o = event.systemPromptOptions;
    o.cwd = workDir;
    o.contextFiles = o.contextFiles.map((f) => ({ ...f, path: toCopy(f.path) }));
    if (st.session.policy.promptNote) o.sections = { ...o.sections, tbound: st.session.policy.promptNote };
  });

  pi.on("tool_execution_end", async (_event, ctx) => { ranTool = true; ui.refresh(ctx); });

  pi.on("agent_settled", async (event, ctx) => {
    const st = governor.state;
    if (st.kind !== "on" || st.session.policy.mode !== "full" || st.session.policy.publish !== "each-run") return;
    const changed = ranTool;
    ranTool = false;
    if (event.aborted) return void (changed && ui.card("run stopped. Its changes are not in your project. They are published after the next finished run, or when tbound turns off.",
      { tone: "wait", title: "Run stopped: its changes are not in your project yet", lines: ["They are published after the next finished run, or when tbound turns off"] }));
    await ui.publish(ctx, st.session);
  });

  pi.on("session_shutdown", async (event, ctx) => {
    if (event.reason !== "quit") return governor.keep();
    const st = governor.state;
    if (st.kind !== "on") return;
    const held = (await ui.turnOff(ctx))?.heldBack ?? [];
    // Pi's screen is gone after quitting, and the last card with it. So say it once more in the terminal.
    if (!held.length || ctx.mode !== "tui") return;
    process.once("exit", () => process.stderr.write(`tbound: ${count(held.length, "held-back change")} not applied: ${held.map((h) => visible(h.path)).join(", ")}\nCopies: ${st.session.paths.metaDir}/review\n`));
  });
}
