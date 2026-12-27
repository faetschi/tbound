// /tbound review: one screen with the held-back changes on top and the selected change's full diff below.
// A person decides on each one, or leaves it for later. There is no "apply all":
// tbound holds a change back because a person should look at it.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Session } from "../core/session.ts";
import type { HeldBack } from "../core/types.ts";
import { BADGE, count, explain, shortReason, visible } from "./cards.ts";

const MAX_LIST = 6; // rows of the file list
const MIN_DIFF = 5; // rows of the diff
const SMALL = 30; // below this many rows the screen shows only the selected file and no empty lines, so the diff gets the room
const QUIET_MS = 800; // longer than the wait before a held key repeats
const MAX_DIFF_LINES = 5000; // shortcut: a longer diff is cut and says so, page through the file itself when that is too short

export type Reviewed = { applied: string[]; discarded: string[] };
type Snapshot = { facts: string; deletes: boolean; overwrites: boolean; diff: string; error?: string; version: string };

// What the person sees, and a version of it: apply compares the version again, so nobody approves one change and gets another.
async function snapshot(s: Session, item: HeldBack): Promise<Snapshot> {
  const [mine, theirs] = await Promise.all([s.paths.realProject, s.paths.workDir].map((root) => lstat(join(root, item.path)).catch(() => undefined)));
  const isExec = (st: typeof mine) => !!st && (st.mode & 0o111) !== 0;
  const deletes = !!mine && !theirs?.isFile(); // also when the agent put a folder in its place
  let diff = "", overwrites = false, error: string | undefined;
  try {
    [diff, overwrites] = await Promise.all([s.diffHeldBack(item), s.changedByUser(item)]);
  } catch (err) { error = err instanceof Error ? err.message : String(err); }
  const facts = [
    !mine ? "new file" : deletes ? "deleted" : "changed", ...(isExec(theirs) && !isExec(mine) && !deletes ? ["becomes executable"] : []),
    ...(overwrites ? ["you changed it too"] : []), ...(diff.includes("\0") ? ["binary, shown as text"] : []),
  ].join(", ");
  return { facts, deletes, overwrites, diff, error, version: JSON.stringify([diff, error, ...[mine, theirs].map((st) => st && [st.mode, st.size, st.mtimeMs, st.ctimeMs])]) };
}

// Unified diff -> coloured rows with line numbers. Long lines wrap: a cut line could hide what it does.
function diffRows(snap: Snapshot, t: Theme, width: number): { rows: string[]; added: number; removed: number; cut: number } {
  if (snap.error) return { rows: [t.fg("error", `no diff: ${visible(snap.error)}`)], added: 0, removed: 0, cut: 0 };
  const lines = snap.diff.split("\n");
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
  let selected: string | undefined = s.report.heldBack[0]?.path, index = 0, top = 0, page = MIN_DIFF, busy = false, quietUntil = 0;
  let notice = "", armed: "apply" | "discard" | undefined;
  let cache: { snap: Snapshot; width: number; made: ReturnType<typeof diffRows> } | undefined;

  const open = (path: string | undefined) => {
    [selected, top, notice, armed] = [path, 0, "", undefined];
    void load();
  };
  // Another change came onto the screen by itself, so a key pressed or held for the last one must not decide on it.
  const quiet = () => { quietUntil = Date.now() + QUIET_MS; };
  // The list can change while the screen is open: an agent run that ends publishes again.
  const current = (): HeldBack | undefined => {
    const held = s.report.heldBack, at = held.findIndex((h) => h.path === selected);
    index = at >= 0 ? at : Math.min(index, Math.max(0, held.length - 1));
    if (held[index]?.path !== selected) {
      open(held[index]?.path);
      notice = t.fg("warning", "The list changed, this is another change.");
      quiet();
    }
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
    if (next) open(next.path);
  };

  async function decide(action: "apply" | "discard", confirmed: boolean): Promise<void> {
    const item = current(), snap = item && snaps.get(item.path);
    if (!item || !snap) return; // still loading: nothing on the screen to decide on yet
    const name = visible(item.path);
    const warning = action === "discard" ? `This throws away the agent's change to ${name}.` : [
      ...(snap.overwrites ? [`This overwrites your own edits in ${name}.`] : []),
      ...(snap.deletes ? [`This deletes ${name} from your project.`] : []),
      ...(seenToEnd.has(item.path) ? [] : ["You have not seen the whole change yet."]),
    ].join(" ");
    if (warning && !confirmed) {
      armed = action;
      notice = t.fg("warning", `${warning} Press y to ${action} it anyway, or any other key to go back.`);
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
      current(); // moves on to the next change
      notice = t.fg("success", action === "apply" ? `✓ applied ${name} to your project` : `✓ discarded the agent's change to ${name}`);
      if (s.report.heldBack.length === 0) done(result);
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
      const wrap = (line: string) => wrapTextWithAnsi(line, Math.max(10, width - 2)).map((l) => ` ${l}`); // a cut line could lose the question
      const border = t.fg("borderMuted", "─".repeat(width));
      const keys = (pairs: [string, string][]) => pairs.map(([k, what]) => `${t.fg("accent", k)} ${t.fg("muted", what)}`).join("   ");
      const small = tui.terminal.rows < SMALL, gap = small ? [] : [""];
      const title = small && held.length > 1 ? `Review · change ${index + 1} of ${held.length} held back` : `Review · ${count(held.length, "change")} held back, not in your project yet`;
      const head = [border, `${BADGE} ${t.bold(title)}`, ...gap];
      if (!item) return [...head, t.fg("muted", " Nothing is left to review."), "", ` ${keys([["esc", "close"]])}`, border].map(fit);

      if (!small) {
        const first = Math.max(0, Math.min(index - Math.floor(MAX_LIST / 2), held.length - MAX_LIST)), listed = held.slice(first, first + MAX_LIST);
        const nameWidth = Math.min(Math.floor(width * 0.6), Math.max(...listed.map((h) => visible(h.path).length)));
        for (const h of listed) {
          const name = truncateToWidth(visible(h.path), nameWidth, "…", true), why = t.fg("dim", `  ${visible(shortReason(h.rule))}`);
          head.push((h === item ? t.fg("accent", ` → ${name}`) : `   ${name}`) + why);
        }
        if (held.length > MAX_LIST) head.push(t.fg("dim", `   ${index + 1} of ${held.length}`));
      }

      const snap = snaps.get(item.path);
      if (snap && (cache?.snap !== snap || cache.width !== width)) cache = { snap, width, made: diffRows(snap, t, width) };
      const { rows, added, removed, cut } = snap && cache ? cache.made : { rows: [t.fg("dim", " loading the change…")], added: 0, removed: 0, cut: 0 };
      head.push(
        ...gap, ...wrap(t.bold(visible(item.path)) + t.fg("muted", snap ? `  ${snap.facts}  ` : "  ") + (added ? t.fg("toolDiffAdded", `+${added} `) : "") + (removed ? t.fg("toolDiffRemoved", `−${removed}`) : "")),
        ...wrap(t.fg("warning", `Why: ${visible(explain(item.rule))}`)), ...gap,
      );
      const foot = [
        ...gap, ...(notice || !small ? wrap(notice) : []),
        ...wrap(keys([["a", "apply"], ["d", "discard"], ["↑↓", "file"], ["space/b", "scroll"], ["esc", "decide later"]])), border,
      ];
      page = Math.max(small ? 3 : MIN_DIFF, tui.terminal.rows - (small ? 6 : 5) - head.length - foot.length); // 5: Pi's own footer and one line of chat. 6: and the line that counts the rows
      top = Math.max(0, Math.min(top, rows.length - page));
      const below = rows.length - top - page;
      if (snap && below <= 0 && !cut && !snap.error) seenToEnd.add(item.path);
      if (rows.length > page) foot.unshift(t.fg(below > 0 ? "warning" : "dim", `   lines ${top + 1}-${Math.min(rows.length, top + page)} of ${rows.length}${below > 0 ? ` · ${below} more below, space to scroll` : " · end"}`));
      return [...head, ...rows.slice(top, top + page), ...foot].map(fit);
    },
    handleInput(data) {
      if (busy) return;
      const asked = current() && armed; // current() first: a changed list takes the question back
      if (data === "a" || data === "d" || (data === "y" && asked)) {
        if (Date.now() < quietUntil) return quiet(); // a key that is held down keeps waiting
        void decide(data === "a" ? "apply" : data === "d" ? "discard" : asked!, data === "y").finally(() => tui.requestRender());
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
