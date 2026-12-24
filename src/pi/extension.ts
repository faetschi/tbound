// Pi adapter: wiring only. State lives in governor.ts, settings in tbound.json, logic in src/core.
// Keep this file under 80 lines.
import { join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isInside } from "../core/session.ts";
import { createGovernor } from "./governor.ts";
import { registerGovernedTools } from "./tools.ts";
import { droppedLines, setupUi } from "./ui.ts";

export default function tbound(pi: ExtensionAPI) {
  const realCwd = process.cwd();
  const governor = createGovernor(pi, realCwd);
  const ui = setupUi(pi, governor);

  pi.registerFlag("tbound-config", { description: "tbound presets, comma-separated, applied over ~/.pi/agent/tbound.json", type: "string" });
  registerGovernedTools(pi, realCwd, governor, (command, d) => ui.card(`denied: ${d.reason} (${command.slice(0, 80)})`));

  // Pi starts as plain Pi unless the settings say autoStart (thesis and lab presets).
  pi.on("session_start", async (_event, ctx) => {
    let autoStart = true; // settings that cannot be read may have asked for it
    try {
      autoStart = governor.readPolicy().policy.autoStart;
    } catch {
      // turnOn reads them again, reports why and blocks the tools
    }
    if (autoStart) await ui.turnOn(ctx);
    else ui.refresh(ctx);
  });

  // While on, the model must only see the copy's path: the real one is hidden in the sandbox and looks
  // empty, which leads a model to rewrite files from scratch. Pi's documented way: edit the options in place.
  pi.on("before_agent_start", async (event) => {
    await governor.requireGoverned(pi.getActiveTools());
    const st = governor.state;
    if (st.kind !== "on" || st.session.policy.mode !== "full") return; // check mode works in the real project
    const { workDir } = st.session.paths;
    const toCopy = (p: string) => (isInside(p, realCwd) ? join(workDir, relative(realCwd, p)) : p);
    const o = event.systemPromptOptions;
    o.cwd = workDir;
    o.contextFiles = o.contextFiles.map((f) => ({ ...f, path: toCopy(f.path) }));
    if (st.session.policy.promptNote) o.sections = { ...o.sections, tbound: st.session.policy.promptNote };
  });

  pi.on("tool_execution_end", async (_event, ctx) => ui.refresh(ctx));

  pi.on("agent_settled", async (_event, ctx) => {
    const st = governor.state;
    if (st.kind !== "on" || st.session.policy.mode !== "full" || st.session.policy.publish !== "each-run") return;
    const seen = new Set(st.session.report.heldBack.map((h) => h.path));
    const shown = new Set(st.session.dropped.map((d) => JSON.stringify(d)));
    try {
      const report = await st.session.settle();
      if (report.applied.length) ui.card(`published to your project: ${report.applied.join(", ")}`);
      const fresh = report.heldBack.filter((h) => !seen.has(h.path));
      if (fresh.length) ui.card(`held back for your review: ${fresh.map((h) => `${h.path} (${h.rule})`).join(", ")}. See /tbound review`);
      for (const line of droppedLines(st.session.dropped.filter((d) => !shown.has(JSON.stringify(d))))) ui.card(line);
    } catch (err) {
      ui.card(`publish failed: ${err instanceof Error ? err.message : err}`);
    }
    ui.refresh(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    if (governor.state.kind === "on") await ui.turnOff(ctx);
  });
}
