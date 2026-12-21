// Pi adapter: wiring only. Settings live in tbound.json (src/core/config.ts), logic in src/core.
// Keep this file under 80 lines.
import { join, relative } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadPolicy } from "../core/config.ts";
import { isInside, Session } from "../core/session.ts";
import { registerGovernedTools } from "./tools.ts";
import { setupUi } from "./ui.ts";

// Config sources, later wins: ~/.pi/agent/tbound.json, then --tbound-config or TBOUND_CONFIG (for presets).
// Never a file inside the project: the governed project must not loosen its own rules.
const configFiles = (pi: ExtensionAPI): string[] => {
  const extra = pi.getFlag("tbound-config") ?? process.env.TBOUND_CONFIG;
  return [join(getAgentDir(), "tbound.json"), ...(typeof extra === "string" && extra ? [extra] : [])];
};

export default function tbound(pi: ExtensionAPI) {
  const realCwd = process.cwd();
  let session: Session | undefined;
  let loadedFiles: string[] = [];
  let startError = "it has not started yet";
  const get = () => session;
  const ui = setupUi(pi, get, () => loadedFiles);

  pi.registerFlag("tbound-config", { description: "tbound config file, applied over ~/.pi/agent/tbound.json", type: "string" });
  registerGovernedTools(pi, realCwd, get, () => startError, (command, d) => ui.card(`denied: ${d.reason} (${command.slice(0, 80)})`));

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setStatus("tbound", "tbound: preparing copy…");
    try {
      const { policy, loaded } = loadPolicy(configFiles(pi));
      loadedFiles = loaded;
      session = await Session.start({ realProject: realCwd, policy });
      pi.setActiveTools(session.policy.tools); // the fixed tool list: nothing ungoverned stays active
    } catch (err) {
      session = undefined;
      startError = `it could not start (${err instanceof Error ? err.message : err})`;
      ctx.ui.notify(`tbound ${startError}, so its tools are disabled`, "error");
    }
    ui.refresh(ctx);
  });

  // The model must only ever see the copy's path: the real one is hidden in the sandbox and looks empty,
  // which leads a model to rewrite files from scratch. Pi's documented way: edit the prompt options in place.
  pi.on("before_agent_start", async (event) => {
    if (!session) return;
    const { workDir } = session.paths;
    const toCopy = (p: string) => (isInside(p, realCwd) ? join(workDir, relative(realCwd, p)) : p);
    const o = event.systemPromptOptions;
    o.cwd = workDir;
    o.contextFiles = o.contextFiles.map((f) => ({ ...f, path: toCopy(f.path) }));
    if (session.policy.promptNote) o.sections = { ...o.sections, tbound: session.policy.promptNote };
  });

  pi.on("tool_execution_end", async (_event, ctx) => ui.refresh(ctx));

  pi.on("agent_settled", async (_event, ctx) => {
    if (!session || session.policy.publish !== "each-run") return;
    const seen = new Set(session.report.heldBack.map((h) => h.path));
    try {
      const report = await session.settle();
      const fresh = report.heldBack.filter((h) => !seen.has(h.path));
      if (fresh.length) ui.card(`held back for your review: ${fresh.map((h) => `${h.path} (${h.rule})`).join(", ")}. See /tbound review`);
    } catch (err) {
      ctx.ui.notify(`tbound publish failed: ${err instanceof Error ? err.message : err}`, "error");
    }
    ui.refresh(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    if (!session) return;
    const s = session;
    session = undefined;
    const report = await s.finish().catch(() => s.report);
    const msg = `tbound: ${s.stats.applied} applied, ${report.heldBack.length} held back. Log and review: ${s.paths.metaDir}`;
    if (ctx.hasUI) ctx.ui.notify(msg, report.heldBack.length ? "warning" : "info");
  });
}
