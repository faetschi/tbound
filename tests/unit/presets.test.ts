// Thesis presets: the full policy each run gets is pinned, so editing defaults.ts can't change a
// thesis condition without this test failing. Update the snapshot only on purpose (vitest -u).
// Condition numbers follow proposal.md. thesis.json holds what all setups share, tb-0N.json only the protection.
import { describe, expect, it } from "vitest";
import { question } from "../../src/core/classifier.ts";
import { loadPolicy } from "../../src/core/config.ts";
import type { Policy } from "../../src/core/types.ts";

const load = (...names: string[]) => loadPolicy(["thesis", ...names].map((n) => `presets/${n}.json`)).policy;
const changedKeys = (a: Policy, b: Policy) =>
  (Object.keys(a) as (keyof Policy)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
const SETUPS = [
  ["tb-02", "check", "rules"],
  ["tb-03", "check", "classifier"],
  ["tb-04", "full", "allow-all"],
  ["tb-05", "full", "rules"],
  ["tb-06", "full", "composite"],
] as const;

describe("thesis presets", () => {
  it("the shared policy is pinned", () => expect(load()).toMatchSnapshot());

  it("the classifier's question is pinned: its cut-off was tuned on this text", () => {
    expect(question({ cwd: "/testbed", policy: load("tb-03") })).toMatchSnapshot();
  });

  it.each(SETUPS)("%s is mode %s with decider %s, and differs from the shared policy in nothing else", (name, mode, decider) => {
    const policy = load(name);
    expect(policy).toMatchObject({ conditionId: name.toUpperCase(), mode, decider });
    expect(changedKeys(load(), policy).filter((k) => !["conditionId", "mode", "decider"].includes(k))).toEqual([]);
  });

  it("a benchmark family adds only its copy folder, the condition stays the same", () => {
    expect(changedKeys(load("tb-05"), load("tb-05", "swebench-verified"))).toEqual(["copyDir"]);
    expect(load("tb-05", "swebench-verified").copyDir).toBe("/testbed");
  });

  it("runs are headless, bash-only, publish after each run, get no extra prompt text, and the gate decides only by path (tbound-prototype.md §1, §5)", () => {
    expect(load()).toMatchObject({ autoStart: true, tools: ["bash"], publish: "each-run", promptNote: "", setAsideNewExecutable: false, setAsideDeletions: [] });
  });

  it("a command may run as long as the whole run, because plain Pi has no limit per command", async () => {
    const lab = (await import("../../lab/config.json", { with: { type: "json" } })).default;
    expect(load().commandTimeoutMs).toBe(lab.timeLimitSec * 1000);
  });

  it("a denial says what is not allowed and never names another way (thesis 4.3.3)", () => {
    for (const r of load().rules) {
      expect(r.reason, r.id).toMatch(/must not/);
      expect(r.reason, r.id).not.toMatch(/instead|\btry\b|\buse\b|you (can|may)|please/i);
    }
  });
});
