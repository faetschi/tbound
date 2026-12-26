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
// on and copy are read back later from Pi's session file: what the user last chose, and the copy the chat talks about.
export type Card = { text: string; view?: View; on?: boolean; copy?: string };

// tbound's own mark on every card: a shield and its name, bold, on a solid teal badge. Pi's themes use no
// background colour like it, so tbound's messages stand out from the chat at a glance.
export const BADGE = "\x1b[1;38;2;240;253;250;48;2;15;118;110m ⛉ tbound \x1b[0m";
const MARK = { good: ["success", "✓"], stop: ["error", "✗"], wait: ["warning", "●"] } as const;
const MAX_ITEMS = 6;
const INDENT = "    ";

// Commands, paths and diffs come from the agent. Control codes could move the cursor or recolour the screen, and
// invisible or direction-changing characters could hide text from the person who reviews it, so all of them are shown.
// Only the emoji mark U+FE0F right after a symbol stays as it is.
export const visible = (text: string): string =>
  text.replace(/\t/g, "    ").replace(/(?!(?<=\p{Extended_Pictographic})\uFE0F)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/gu, (c) => {
    const code = c.codePointAt(0)!;
    if (code < 0x20) return String.fromCodePoint(0x2400 + code); // ␛, ␍, ...
    return code === 0x7f ? "␡" : `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>`;
  });

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Gate rule -> a few words for a list, and why a person should look at it.
const REASONS: Record<string, [short: string, why: string]> = {
  "changed-on-both-sides": ["you changed it too", "you changed this file too, so tbound will not overwrite your version"],
  "outside-scope": ["outside the allowed folders", "outside the folders tbound publishes on its own"],
  "risky: new executable": ["new executable", "the agent made this file executable"],
  "risky: deletion": ["deletion", "deleting this file needs your approval"],
};
const reason = (rule: string) => REASONS[rule]
  ?? (rule.startsWith("risky: ") ? ["can act later", `files like this act later (CI, hooks, packages, agent instructions) · ${rule.slice(7)}`] : [rule, rule]);
export const shortReason = (rule: string): string => reason(rule)[0]!;
export const explain = (rule: string): string => reason(rule)[1]!;

// One line: Pi already shows the command and the denial right above it.
export function deniedCard(command: string, d: Denial): Card {
  return {
    text: `denied: ${d.reason} (${visible(command.slice(0, 80))})`,
    view: {
      // d.error: the check itself broke, so nobody judged the command. That is not the command's fault.
      tone: "stop", title: d.error ? `Not run, the command check failed: ${d.reason}` : `Denied: ${d.reason}`,
      details: [`$ ${visible(command.trim())}`, `rule: ${d.ruleId}`],
    },
  };
}

export function publishedCard(applied: string[], isDeleted: (path: string) => boolean, someHeldBack = false): Card {
  const names = applied.map((p) => visible(p) + (isDeleted(p) ? " (deleted)" : ""));
  return { text: `published to your project: ${names.join(", ")}`, view: { tone: "good", title: `Published to your project: ${count(applied.length, "file")}`, items: names,
    lines: someHeldBack ? ["They may not work until you apply what is held back: /tbound review"] : [] } };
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
