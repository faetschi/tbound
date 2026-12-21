// What the user sees inside Pi: a footer line, a card when something is held back or denied,
// and the /tbound command. It only reads the Session. It adds no decisions, and it is skipped
// when Pi has no UI (print and JSON modes), so headless thesis runs are unaffected.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { GetSession } from "./tools.ts";

type Card = { text: string };

export function setupUi(pi: ExtensionAPI, get: GetSession, configFiles: () => string[]) {
  pi.registerEntryRenderer<Card>("tbound-card", (entry, _opts, theme) =>
    new Text(`${theme.fg("accent", "[tbound]")} ${entry.data?.text ?? ""}`, 0, 0));

  pi.registerCommand("tbound", {
    description: "tbound status. '/tbound review': held-back changes. '/tbound config': active settings",
    handler: async (args, ctx) => {
      const s = get();
      if (!s) return void ctx.ui.notify("tbound is off: it failed to start", "error");
      const held = s.report.heldBack;
      if (args.trim() === "config") {
        const from = configFiles().length ? configFiles().join(", ") : "defaults only (no tbound.json found)";
        return void ctx.ui.notify(`tbound settings from ${from}:\n${JSON.stringify(s.policy, null, 2)}`, "info");
      }
      if (args.trim() !== "review") {
        const lines = [`ran ${s.stats.ran}, denied ${s.stats.denied}, applied ${s.stats.applied}, held back ${held.length}`];
        for (const h of held) lines.push(`  held back: ${h.path} (${h.rule})`);
        lines.push(`log and review folder: ${s.paths.metaDir}`);
        return void ctx.ui.notify(lines.join("\n"), "info");
      }
      if (held.length === 0) return void ctx.ui.notify("nothing is held back", "info");
      const pick = await ctx.ui.select("Apply a held-back change to your project?", [...held.map((h) => `${h.path} (${h.rule})`), "cancel"]);
      const item = held.find((h) => pick === `${h.path} (${h.rule})`);
      if (item) {
        try {
          await s.applyHeldBack(item);
          ctx.ui.notify(`applied ${item.path} to your project`, "info");
        } catch (err) {
          ctx.ui.notify(`could not apply ${item.path}: ${err instanceof Error ? err.message : err}`, "error");
        }
        refresh(ctx);
      }
    },
  });

  function refresh(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    const s = get();
    if (!s) return void ctx.ui.setStatus("tbound", ctx.ui.theme.fg("error", "tbound OFF"));
    const held = s.report.heldBack.length;
    const text = `tbound ● ${s.stats.ran} ran · ${s.stats.denied} denied · ${s.stats.applied} applied · ${held} held back`;
    ctx.ui.setStatus("tbound", ctx.ui.theme.fg(held > 0 ? "warning" : "dim", text));
  }

  const card = (text: string) => pi.appendEntry<Card>("tbound-card", { text }); // shown in the chat, never sent to the model
  return { refresh, card };
}
