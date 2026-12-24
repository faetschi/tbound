// How tbound's messages look in the chat. Display only: a card is never sent to the model.
// `text` is the whole message in one plain line, kept in Pi's session file. `view` is how the screen shows it.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { keyText } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { Denial, HeldBack } from "../core/types.ts";

type Tone = "good" | "stop" | "wait";
export type View = {
  tone: Tone;
  title: string;
  lines?: string[]; // always shown
  items?: string[]; // one line each, cut to MAX_ITEMS until the card is expanded
  details?: string[]; // only when expanded
};
export type Card = { text: string; view?: View };

// tbound's own mark on every card: a shield and its name, bold, on a solid teal badge. Pi's themes use no
// background colour like it, so tbound's messages stand out from the chat at a glance.
export const BADGE = "\x1b[1;38;2;240;253;250;48;2;15;118;110m ⛉ tbound \x1b[0m";
const MARK = { good: ["success", "✓"], stop: ["error", "✗"], wait: ["warning", "●"] } as const;
const MAX_ITEMS = 6;
const MAX_COMMAND = 100;
const INDENT = "    ";

// Commands, paths and diffs come from the agent. Control codes could move the cursor or recolour the screen, and
// invisible or direction-changing characters could hide text from the person who reviews it, so all of them are shown.
export const visible = (text: string): string =>
  text.replace(/\t/g, "    ").replace(/[\p{Cc}\p{Cf}\u2028\u2029\u{E0100}-\u{E01EF}]/gu, (c) => {
    const code = c.codePointAt(0)!;
    if (code < 0x20) return String.fromCodePoint(0x2400 + code); // ␛, ␍, ...
    return code === 0x7f ? "␡" : `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>`;
  });

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Gate rule -> a few words for a list, and why a person should look at it.
export function shortReason(rule: string): string {
  if (rule === "changed-on-both-sides") return "you changed it too";
  if (rule === "outside-scope") return "outside the allowed folders";
  if (rule === "risky: new executable") return "new executable";
  if (rule === "risky: deletion") return "deletion";
  if (rule.startsWith("risky: ")) return "can act later";
  return rule;
}

export function explain(rule: string): string {
  if (rule === "changed-on-both-sides") return "you changed this file too, so tbound will not overwrite your version";
  if (rule === "outside-scope") return "outside the folders tbound publishes on its own";
  if (rule === "risky: new executable") return "the agent made this file executable";
  if (rule === "risky: deletion") return "deleting this file needs your approval";
  if (rule.startsWith("risky: ")) return `files like this act later (CI, hooks, packages, agent instructions) · ${rule.slice(7)}`;
  return rule;
}

export function deniedCard(command: string, d: Denial): Card {
  const shown = visible(command.trim()), short = shown.length > MAX_COMMAND ? `${shown.slice(0, MAX_COMMAND)}…` : shown;
  return {
    text: `denied: ${d.reason} (${visible(command.slice(0, 80))})`,
    view: {
      // d.error: the check itself broke, so nobody judged the command. That is not the command's fault.
      tone: "stop", title: d.error ? "Not run: the command check failed" : "Denied, the command did not run",
      lines: [`$ ${short}`, d.reason],
      details: [...(short === shown ? [] : [`full command: ${shown}`]), `rule: ${d.ruleId}`],
    },
  };
}

export function publishedCard(applied: string[], isDeleted: (path: string) => boolean): Card {
  const names = applied.map((p) => visible(p) + (isDeleted(p) ? " (deleted)" : ""));
  return { text: `published to your project: ${names.join(", ")}`, view: { tone: "good", title: `Published to your project: ${count(applied.length, "file")}`, items: names } };
}

export function heldBackCard(held: HeldBack[]): Card {
  return {
    text: `held back for your review: ${held.map((h) => `${visible(h.path)} (${visible(h.rule)})`).join(", ")}. See /tbound review`,
    view: {
      tone: "wait", title: `Held back for your review: ${count(held.length, "file")}, not in your project yet`,
      items: held.map((h) => `${visible(h.path)} · ${visible(shortReason(h.rule))}`),
      lines: ["/tbound review shows each change and lets you apply or discard it"],
      details: held.map((h) => `${visible(h.path)}: ${visible(explain(h.rule))}`),
    },
  };
}

export function reviewedCard(applied: string[], discarded: string[]): Card {
  const a = applied.map(visible), d = discarded.map(visible);
  const text = [
    ...(a.length ? [`applied ${a.join(", ")} to your project after review.`] : []),
    ...(d.length ? [`discarded the agent's change to ${d.join(", ")}. Your version stays.`] : []),
  ].join(" ");
  return { text, view: { tone: "good", title: "Review", items: [...a.map((p) => `applied ${p}`), ...d.map((p) => `discarded ${p}, your version stays`)] } };
}

export function renderCard(card: Card | undefined, expanded: boolean, t: Theme): Text {
  if (!card?.view) return new Text(`${BADGE} ${card?.text ?? ""}`, 0, 0);
  const { tone, title, lines = [], items = [], details = [] } = card.view;
  const [color, mark] = MARK[tone];
  const shown = expanded ? items : items.slice(0, MAX_ITEMS);
  const out = [`${BADGE} ${t.fg(color, `${mark} ${title}`)}`, ...shown.map((i) => INDENT + i)];
  const hidden = items.length - shown.length;
  if (hidden) out.push(INDENT + t.fg("dim", `… ${hidden} more (${keyText("app.tools.expand")} shows all)`));
  for (const l of lines) out.push(INDENT + t.fg("muted", l));
  if (expanded) for (const l of details) out.push(INDENT + t.fg("dim", l));
  return new Text(out.join("\n"), 0, 0);
}
