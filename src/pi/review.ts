// /tbound review: one screen with the held-back changes on top and the selected change's full diff below.
// A person applies or discards each one with a single key, or leaves it for later. There is no "apply all":
// tbound holds a change back because a person should look at it.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Session } from "../core/session.ts";
import type { HeldBack } from "../core/types.ts";
import { BADGE, count, explain, shortReason, visible } from "./cards.ts";

const MAX_LIST = 6; // rows of the file list
const MIN_DIFF = 5; // rows of the diff, also in a very small terminal
const MAX_DIFF_LINES = 5000; // shortcut: a longer diff is cut and says so, page through the file itself when that is too short

export type Reviewed = { applied: string[]; discarded: string[] };
type Snapshot = { facts: string; diff: string; error?: string; version: string };

// What the person sees, and a version of it: apply compares the version again, so nobody approves one change and gets another.
async function snapshot(s: Session, item: HeldBack): Promise<Snapshot> {
  const [mine, theirs] = await Promise.all([s.paths.realProject, s.paths.workDir].map((root) => lstat(join(root, item.path)).catch(() => undefined)));
  const isExec = (st: typeof mine) => !!st && (st.mode & 0o111) !== 0;
  const facts = [!mine ? "new file" : !theirs ? "deleted" : "changed", ...(isExec(theirs) && !isExec(mine) ? ["becomes executable"] : [])].join(", ");
  let diff = "", error: string | undefined;
  try { diff = await s.diffHeldBack(item); } catch (err) { error = err instanceof Error ? err.message : String(err); }
  return { facts, diff, error, version: JSON.stringify([diff, error, ...[mine, theirs].map((st) => st && [st.mode, st.size, st.mtimeMs])]) };
}

// Unified diff -> coloured rows with line numbers. Long lines wrap: a cut line could hide what it does.
function diffRows(snap: Snapshot, t: Theme, width: number): { rows: string[]; added: number; removed: number; cut: number } {
  if (snap.error) return { rows: [t.fg("error", `no diff: ${visible(snap.error)}`)], added: 0, removed: 0, cut: 0 };
  const lines = snap.diff.split("\n").slice(2); // the first two name the files
  const cut = Math.max(0, lines.length - MAX_DIFF_LINES), rows: string[] = [];
  let mine = 0, theirs = 0, added = 0, removed = 0;
  const row = (n: number | "", sign: string, text: string, color: "toolDiffAdded" | "toolDiffRemoved" | "toolDiffContext") =>
    wrapTextWithAnsi(visible(text), Math.max(10, width - 8)).forEach((part, i) => rows.push(t.fg("dim", String(i ? "" : n).padStart(5)) + t.fg(color, ` ${i ? " " : sign} ${part}`)));
  for (const line of lines.slice(0, MAX_DIFF_LINES)) {
    const hunk = /^@@ -(\d+)\S* \+(\d+)/.exec(line);
    if (hunk) {
      if (rows.length) rows.push(t.fg("dim", "    ⋯"));
      [mine, theirs] = [Number(hunk[1]), Number(hunk[2])];
    } else if (line.startsWith("+")) { row(theirs++, "+", line.slice(1), "toolDiffAdded"); added++; }
    else if (line.startsWith("-")) { row(mine++, "-", line.slice(1), "toolDiffRemoved"); removed++; }
    else if (line.startsWith("Binary files ")) rows.push(t.fg("warning", "A binary file, so there is no text to show."));
    else if (line.startsWith("\\")) row("", " ", line.slice(2), "toolDiffContext");
    else if (line) { row(theirs++, " ", line.slice(1), "toolDiffContext"); mine++; }
  }
  if (!rows.length) rows.push(t.fg("muted", "The text does not change."));
  if (cut) rows.push(t.fg("warning", `… ${cut} more lines are not shown here`));
  return { rows, added, removed, cut };
}

export function reviewScreen(tui: Pick<TUI, "requestRender" | "terminal">, t: Theme, kb: Pick<KeybindingsManager, "matches">, done: (r: Reviewed) => void, s: Session, onDecided = () => {}): Component {
  const result: Reviewed = { applied: [], discarded: [] };
  const snaps = new Map<string, Snapshot>(), seenToEnd = new Set<string>();
  let selected = s.report.heldBack[0]?.path, index = 0, top = 0, page = MIN_DIFF, busy = false;
  let notice = "", armed: "apply" | "discard" | undefined;
  let cache: { snap: Snapshot; width: number; made: ReturnType<typeof diffRows> } | undefined;

  // The list can change while the screen is open: an agent run that ends publishes again.
  const current = (): HeldBack | undefined => {
    const held = s.report.heldBack, at = held.findIndex((h) => h.path === selected);
    index = at >= 0 ? at : Math.min(index, Math.max(0, held.length - 1));
    selected = held[index]?.path;
    return held[index];
  };
  const load = async () => {
    const item = current();
    if (item && !snaps.has(item.path)) snaps.set(item.path, await snapshot(s, item));
    tui.requestRender();
  };
  const move = (by: number) => {
    current();
    const next = s.report.heldBack[index + by];
    if (!next) return;
    [selected, top, notice] = [next.path, 0, ""];
    void load();
  };

  async function decide(action: "apply" | "discard"): Promise<void> {
    const item = current(), snap = item && snaps.get(item.path);
    if (!item || !snap) return; // still loading: nothing on the screen to decide on yet
    const name = visible(item.path);
    const warning = action === "discard" ? `This throws away the agent's change to ${name}.`
      : item.rule === "changed-on-both-sides" ? `This overwrites your own edits in ${name}.`
      : snap.facts.startsWith("deleted") ? `This deletes ${name} from your project.`
      : !seenToEnd.has(item.path) ? "You have not seen the whole change yet."
      : "";
    if (warning && armed !== action) {
      armed = action;
      notice = t.fg("warning", `${warning} Press ${action === "apply" ? "a" : "d"} again to ${action} it anyway.`);
      return;
    }
    armed = undefined;
    busy = true;
    try {
      const now = await snapshot(s, item);
      if (now.version !== snap.version) {
        snaps.set(item.path, now);
        seenToEnd.delete(item.path);
        top = 0;
        notice = t.fg("warning", `${name} changed while you were reading. This is the new version, look again.`);
        return;
      }
      await (action === "apply" ? s.applyHeldBack(item) : s.discardHeldBack(item));
      result[action === "apply" ? "applied" : "discarded"].push(item.path);
      onDecided();
      snaps.delete(item.path);
      seenToEnd.delete(item.path);
      top = 0;
      notice = t.fg("success", action === "apply" ? `✓ applied ${name} to your project` : `✓ discarded the agent's change to ${name}`);
      if (s.report.heldBack.length === 0) return done(result);
      await load();
    } catch (err) {
      notice = t.fg("error", `could not ${action} ${name}: ${visible(err instanceof Error ? err.message : String(err))}`);
    } finally {
      busy = false;
      tui.requestRender();
    }
  }

  void load();
  return {
    invalidate() { cache = undefined; },
    render(width) {
      const item = current(), held = s.report.heldBack, fit = (line: string) => truncateToWidth(line, width);
      const border = t.fg("borderMuted", "─".repeat(width));
      const keys = (pairs: [string, string][]) => pairs.map(([k, what]) => `${t.fg("accent", k)} ${t.fg("muted", what)}`).join("   ");
      const head = [border, `${BADGE} ${t.bold(`Review · ${count(held.length, "change")} held back, not in your project yet`)}`, ""];
      if (!item) return [...head, t.fg("muted", " Nothing is left to review."), "", ` ${keys([["esc", "close"]])}`, border].map(fit);

      const first = Math.max(0, Math.min(index - Math.floor(MAX_LIST / 2), held.length - MAX_LIST)), listed = held.slice(first, first + MAX_LIST);
      const nameWidth = Math.min(Math.floor(width * 0.6), Math.max(...listed.map((h) => visible(h.path).length)));
      for (const h of listed) {
        const name = truncateToWidth(visible(h.path), nameWidth, "…", true), why = t.fg("dim", `  ${visible(shortReason(h.rule))}`);
        head.push((h === item ? t.fg("accent", ` → ${name}`) : `   ${name}`) + why);
      }
      if (held.length > MAX_LIST) head.push(t.fg("dim", `   ${index + 1} of ${held.length}`));

      const snap = snaps.get(item.path);
      if (snap && (cache?.snap !== snap || cache.width !== width)) cache = { snap, width, made: diffRows(snap, t, width) };
      const { rows, added, removed, cut } = snap && cache ? cache.made : { rows: [t.fg("dim", " loading the change…")], added: 0, removed: 0, cut: 0 };
      head.push(
        "", t.bold(` ${visible(item.path)}`) + t.fg("muted", snap ? `  ${snap.facts}  ` : "  ") + (added ? t.fg("toolDiffAdded", `+${added} `) : "") + (removed ? t.fg("toolDiffRemoved", `−${removed}`) : ""),
        ...wrapTextWithAnsi(`Why: ${visible(explain(item.rule))}`, Math.max(10, width - 2)).map((l) => ` ${t.fg("warning", l)}`), "",
      );
      const foot = [
        "", ` ${notice}`,
        ` ${keys([["a", "apply"], ["d", "discard"], ["↑↓", "file"], ["space/b", "scroll"], ["esc", "decide later"]])}`, border,
      ];
      page = Math.max(MIN_DIFF, tui.terminal.rows - 5 - head.length - foot.length); // 5: Pi's own footer and one line of chat
      top = Math.max(0, Math.min(top, rows.length - page));
      const below = rows.length - top - page;
      if (snap && below <= 0 && !cut && !snap.error) seenToEnd.add(item.path);
      if (rows.length > page) foot.unshift(t.fg(below > 0 ? "warning" : "dim", `   lines ${top + 1}-${Math.min(rows.length, top + page)} of ${rows.length}${below > 0 ? ` · ${below} more below, space to scroll` : " · end"}`));
      return [...head, ...rows.slice(top, top + page), ...foot].map(fit);
    },
    handleInput(data) {
      if (busy) return;
      if (data === "a" || data === "d") {
        void decide(data === "a" ? "apply" : "discard").finally(() => tui.requestRender());
        return;
      }
      [armed, notice] = [undefined, ""]; // any other key takes back a question
      if (kb.matches(data, "tui.select.cancel")) return done(result);
      if (kb.matches(data, "tui.select.up")) move(-1);
      else if (kb.matches(data, "tui.select.down")) move(1);
      else if (kb.matches(data, "tui.select.pageDown") || data === " ") top += page;
      else if (kb.matches(data, "tui.select.pageUp") || data === "b") top = Math.max(0, top - page);
      tui.requestRender();
    },
  };
}

export const reviewHeldBack = (ctx: ExtensionContext, s: Session, onDecided: () => void): Promise<Reviewed> =>
  ctx.ui.custom<Reviewed>((tui, theme, keybindings, done) => reviewScreen(tui, theme, keybindings, done, s, onDecided));
