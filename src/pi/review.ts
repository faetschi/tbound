// /tbound review: go through held-back changes one at a time. For each, see why it was held back and its
// diff, then apply it to the project, discard it (keep the project's version), or decide later.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Session } from "../core/session.ts";

const MAX_DIFF_LINES = 40; // a longer diff is cut; the full file is in the review folder

// Gate rule -> why a person should look at it.
export function explain(rule: string): string {
  if (rule === "changed-on-both-sides") return "you changed this file too, so tbound will not overwrite your version";
  if (rule === "outside-scope") return "outside the folders tbound publishes on its own";
  if (rule === "risky: new executable") return "the agent made this file executable";
  if (rule === "risky: deletion") return "deleting this file needs your approval";
  if (rule.startsWith("risky: ")) return `files like this act later (CI, hooks, packages, agent instructions) · ${rule.slice(7)}`;
  return rule;
}

const ACTIONS = { apply: "Apply to my project", discard: "Discard (keep my version)", later: "Decide later" } as const;

export async function reviewHeldBack(ctx: ExtensionContext, s: Session, card: (text: string) => void): Promise<void> {
  const t = ctx.ui.theme;
  const color = (line: string) =>
    line.startsWith("+") ? t.fg("success", line) : line.startsWith("-") ? t.fg("error", line) : line.startsWith("@@") ? t.fg("accent", line) : line;
  for (;;) {
    const held = s.report.heldBack;
    if (held.length === 0) return void ctx.ui.notify("nothing is held back", "info");
    const labels = held.map((h) => `${h.path}  ·  ${explain(h.rule)}`);
    const pick = await ctx.ui.select(`Held back for your review (${held.length})`, [...labels, "Done"]);
    const item = held[labels.indexOf(pick ?? "")];
    if (!item) return;

    let diff: string;
    try { diff = await s.diffHeldBack(item); } catch (err) { diff = `(no diff: ${err instanceof Error ? err.message : err})`; }
    const lines = diff.split("\n");
    const shown = lines.slice(0, MAX_DIFF_LINES).map(color);
    if (lines.length > MAX_DIFF_LINES) shown.push(t.fg("dim", `… ${lines.length - MAX_DIFF_LINES} more lines. Full file: ${s.paths.metaDir}/review/files/${item.path}`));

    const choice = await ctx.ui.select(`${item.path}\n${t.fg("dim", explain(item.rule))}\n\n${shown.join("\n")}`, Object.values(ACTIONS));
    try {
      if (choice === ACTIONS.apply) {
        await s.applyHeldBack(item);
        card(`applied ${item.path} to your project after review.`);
      } else if (choice === ACTIONS.discard) {
        await s.discardHeldBack(item);
        card(`discarded the agent's change to ${item.path}. Your version stays.`);
      }
    } catch (err) {
      ctx.ui.notify(`could not ${choice === ACTIONS.apply ? "apply" : "discard"} ${item.path}: ${err instanceof Error ? err.message : err}`, "error");
    }
  }
}
