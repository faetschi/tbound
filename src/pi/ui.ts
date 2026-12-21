// What the user sees inside Pi: one footer line that always shows tbound's state, a card in the chat
// for each event worth noticing (never sent to the model), and the /tbound command.
// Display only: it reads the governor's state and makes no decisions. Without a UI (print and JSON
// modes) the footer and dialogs are skipped.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { Governor } from "./governor.ts";

type Card = { text: string };

const SUBCOMMANDS = [
  { value: "on", label: "on", description: "govern this session: sandboxed copy, rules, publish gate" },
  { value: "off", label: "off", description: "publish allowed changes and go back to plain Pi" },
  { value: "review", label: "review", description: "look at a held-back change and apply it" },
  { value: "config", label: "config", description: "show the active tbound settings" },
];

export function setupUi(pi: ExtensionAPI, governor: Governor) {
  const card = (text: string) => pi.appendEntry<Card>("tbound-card", { text });

  pi.registerEntryRenderer<Card>("tbound-card", (entry, _opts, theme) =>
    new Text(`${theme.fg("accent", "[tbound]")} ${entry.data?.text ?? ""}`, 0, 0));

  function refresh(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    const st = governor.state, t = ctx.ui.theme;
    if (st.kind === "off") return void ctx.ui.setStatus("tbound", t.fg("dim", "tbound off · /tbound on to govern"));
    if (st.kind === "starting") return void ctx.ui.setStatus("tbound", t.fg("dim", "tbound: preparing copy…"));
    if (st.kind === "failed") return void ctx.ui.setStatus("tbound", t.fg("error", "tbound FAILED · tools blocked · /tbound off"));
    const s = st.session, held = s.report.heldBack.length;
    const text = `tbound ● on · ${s.stats.ran} ran · ${s.stats.denied} denied · ${s.stats.applied} applied · ${held} held back`;
    ctx.ui.setStatus("tbound", t.fg(held > 0 ? "warning" : "success", text));
  }

  async function turnOn(ctx: ExtensionContext): Promise<void> {
    refresh(ctx);
    const st = await governor.start();
    if (st.kind === "on") {
      card(`on. Commands run in a sandboxed copy of ${st.session.paths.realProject}. Allowed changes reach your project after each run; risky ones are held back.`);
    } else if (st.kind === "failed") {
      card(`could not start: ${st.reason}. Tools are blocked until you fix it or run /tbound off.`);
      if (ctx.hasUI) ctx.ui.notify(`tbound could not start: ${st.reason}`, "error");
    }
    refresh(ctx);
  }

  async function turnOff(ctx: ExtensionContext): Promise<void> {
    const before = governor.state;
    const report = await governor.stop();
    if (before.kind === "on" && report) {
      const s = before.session;
      card(`off. ${s.stats.applied} changes applied, ${report.heldBack.length} held back. Log and held-back files: ${s.paths.metaDir}`);
    } else if (before.kind !== "off") card("off.");
    refresh(ctx);
  }

  pi.registerCommand("tbound", {
    description: "tbound governance: on, off, review, config (no argument: status)",
    getArgumentCompletions: (prefix) => SUBCOMMANDS.filter((c) => c.value.startsWith(prefix.trim())),
    handler: async (args, ctx) => {
      const sub = args.trim();
      if (sub === "on") return turnOn(ctx);
      if (sub === "off") return turnOff(ctx);
      if (sub === "config") {
        const { policy, loaded } = governor.readPolicy();
        const from = loaded.length ? loaded.join(", ") : "defaults only (no tbound.json found)";
        return void ctx.ui.notify(`tbound settings from ${from}:\n${JSON.stringify(policy, null, 2)}`, "info");
      }
      const st = governor.state;
      if (st.kind !== "on") {
        const msg = st.kind === "failed" ? `tbound failed: ${st.reason}` : `tbound is ${st.kind}. /tbound on to govern this session.`;
        return void ctx.ui.notify(msg, st.kind === "failed" ? "error" : "info");
      }
      const s = st.session, held = s.report.heldBack;
      if (sub !== "review") {
        const lines = [`tbound on · ran ${s.stats.ran}, denied ${s.stats.denied}, applied ${s.stats.applied}, held back ${held.length}`];
        for (const h of held) lines.push(`  held back: ${h.path} (${h.rule})`);
        lines.push(`copy: ${s.paths.workDir}`, `log and review: ${s.paths.metaDir}`);
        return void ctx.ui.notify(lines.join("\n"), "info");
      }
      if (held.length === 0) return void ctx.ui.notify("nothing is held back", "info");
      const pick = await ctx.ui.select("Apply a held-back change to your project?", [...held.map((h) => `${h.path} (${h.rule})`), "cancel"]);
      const item = held.find((h) => pick === `${h.path} (${h.rule})`);
      if (!item) return;
      try {
        await s.applyHeldBack(item);
        card(`applied ${item.path} to your project after review.`);
      } catch (err) {
        ctx.ui.notify(`could not apply ${item.path}: ${err instanceof Error ? err.message : err}`, "error");
      }
      refresh(ctx);
    },
  });

  return { refresh, card, turnOn, turnOff };
}
