// What the user sees inside Pi: one footer line that always shows tbound's state, a card in the chat
// for each event worth noticing (never sent to the model), and the /tbound command.
// Display only: it reads the governor's state and makes no decisions. Without a UI (print and JSON
// modes) the footer and dialogs are skipped.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { Dropped } from "../core/types.ts";
import type { Governor } from "./governor.ts";
import { reviewHeldBack } from "./review.ts";
import { editSettings } from "./settings.ts";

type Card = { text: string };

// tbound's own mark on every card: a shield and its name, bold, on a solid teal badge. Pi's themes use no
// background colour like it, so tbound's messages stand out from the chat at a glance.
const BADGE = "\x1b[1;38;2;240;253;250;48;2;15;118;110m ⛉ tbound \x1b[0m";

const SUBCOMMANDS = [
  { value: "on", label: "on", description: "govern this session: sandboxed copy, rules, publish gate" },
  { value: "off", label: "off", description: "publish allowed changes and go back to plain Pi" },
  { value: "review", label: "review", description: "see held-back changes with their diff; apply or discard each" },
  { value: "config", label: "config", description: "change tbound settings from a menu" },
];

const MAX_NAMES = 5;
// The agent chooses these names, so control characters must not reach the terminal.
const names = (list: Dropped[]) =>
  list.slice(0, MAX_NAMES).map((d) => d.name.replace(/[\x00-\x1f\x7f-\x9f]/g, "?")).join(", ") + (list.length > MAX_NAMES ? ` and ${list.length - MAX_NAMES} more` : "");

// One line per reason, none when nothing was dropped.
export function droppedLines(dropped: Dropped[]): string[] {
  const files = dropped.filter((d) => d.kind === "file"), git = dropped.filter((d) => d.kind === "git");
  return [
    ...(files.length ? [`dropped, not in your project: ${names(files)}. tbound never publishes symlinks or special files.`] : []),
    ...(git.length ? [`dropped git changes: ${names(git)}. Commits, branches and tags made by the agent never reach your project. Commit the published files yourself.`] : []),
  ];
}

export function setupUi(pi: ExtensionAPI, governor: Governor) {
  const card = (text: string) => pi.appendEntry<Card>("tbound-card", { text });

  pi.registerEntryRenderer<Card>("tbound-card", (entry) => new Text(`${BADGE} ${entry.data?.text ?? ""}`, 0, 0));

  function refresh(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    const st = governor.state, t = ctx.ui.theme;
    if (st.kind === "off") return void ctx.ui.setStatus("tbound", t.fg("dim", "⛉ tbound off · /tbound on to govern"));
    if (st.kind === "starting") return void ctx.ui.setStatus("tbound", t.fg("dim", "⛉ tbound: preparing copy…"));
    if (st.kind === "failed") return void ctx.ui.setStatus("tbound", t.fg("error", "⛉ tbound FAILED · tools blocked · /tbound off"));
    const s = st.session, held = s.report.heldBack.length;
    const counts = `${s.stats.ran} ran · ${s.stats.denied} denied`;
    if (s.policy.mode === "check") return void ctx.ui.setStatus("tbound", t.fg("warning", `⛉ tbound ● check only, no sandbox · ${counts}`));
    const text = `⛉ tbound ● on · ${counts} · ${s.stats.applied} applied · ${held} held back`;
    ctx.ui.setStatus("tbound", t.fg(held > 0 ? "warning" : "success", text));
  }

  async function turnOn(ctx: ExtensionContext): Promise<void> {
    refresh(ctx);
    const st = await governor.start();
    if (st.kind === "on" && st.session.policy.mode === "check") {
      card(`on, check only. bash commands are checked, then run directly in ${st.session.paths.realProject}. There is no sandbox and no review.`);
    } else if (st.kind === "on") {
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
      card(`off. ${s.stats.applied} changes applied, ${report.heldBack.length} held back. Log and held-back files: ${s.paths.metaDir}${droppedLines(s.dropped).map((l) => `\n${l}`).join("")}`);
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
        try {
          return await editSettings(ctx, { read: governor.readPolicy, files: governor.files(), isOn: governor.state.kind === "on" });
        } catch (err) {
          return void ctx.ui.notify(`tbound settings are invalid: ${err instanceof Error ? err.message : err}. Fix ${governor.files().join(" or ")}`, "error");
        }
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
        for (const l of droppedLines(s.dropped)) lines.push(`  ${l}`);
        lines.push(s.policy.mode === "check" ? "check only: commands run in your project" : `copy: ${s.paths.workDir}`, `log and review: ${s.paths.metaDir}`);
        return void ctx.ui.notify(lines.join("\n"), "info");
      }
      await reviewHeldBack(ctx, s, card);
      refresh(ctx);
    },
  });

  return { refresh, card, turnOn, turnOff };
}
