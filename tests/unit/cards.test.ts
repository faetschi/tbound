import { expect, it } from "vitest";
import { deniedCard, heldBackCard, publishedCard, renderCard, reviewedCard, visible } from "../../src/pi/cards.ts";

const theme = { fg: (_c: string, text: string) => text } as never;
const draw = (card: Parameters<typeof renderCard>[0], expanded = false) => renderCard(card, expanded, theme).render(200).join("\n");
const denial = { allow: false as const, decider: "rules" as const, ruleId: "network-tool", reason: "network tools are blocked", usage: { latencyMs: 0 } };

it("a denied command is one line with the reason; expanded also the whole command and the rule", () => {
  const card = deniedCard(`curl ${"x".repeat(200)}END`, denial);
  expect(draw(card)).toContain("✗ Denied: network tools are blocked");
  expect(draw(card)).not.toMatch(/\n|curl|network-tool/);
  expect(draw(card, true).replace(/\s+/g, "")).toMatch(/xEND.*rule:network-tool/);
});

it("a check that failed is not shown as a denied command", () => {
  expect(draw(deniedCard("ls", { ...denial, error: "provider" }))).toContain("Not run, the command check failed");
});

it("a long list is cut until the card is expanded", () => {
  const card = publishedCard(Array.from({ length: 9 }, (_, i) => `f${i}.js`), (p) => p === "f0.js");
  expect(draw(card)).toContain("f0.js (deleted)");
  expect(draw(card)).toContain("… 3 more");
  expect(draw(card)).not.toContain("f8.js");
  expect(draw(card, true)).toContain("f8.js");
});

const evil = "a\x1b[2Jb";
it.each([
  ["held back", heldBackCard([{ path: evil, rule: "outside-scope" }])], ["published", publishedCard([evil], () => false)],
  ["reviewed", reviewedCard([evil], [evil], () => true)], ["denied", deniedCard(evil, denial)],
])("a name or command from the agent cannot send control codes to the terminal: %s", (_name, card) => {
  expect(card.text + draw(card, true) + (card.tell ?? "")).not.toContain("\x1b[2J");
  expect(card.text).toContain("a␛[2Jb");
});

it("cards from sessions before this format still show their text", () => {
  expect(draw({ text: "on. Commands run in a copy." })).toContain("on. Commands run in a copy.");
});

it("shows every invisible character, but leaves normal emoji alone", () => {
  for (const c of ["ㅤ", "ᅟ", "͏", "᠋", "⠀", "︁", "️", "​", "\u{E0041}"]) expect(visible(`a${c}b`)).toMatch(/^a<U\+[0-9A-F]+>b$/);
  expect(visible("✔️ ok 🚀")).toBe("✔️ ok 🚀");
});
