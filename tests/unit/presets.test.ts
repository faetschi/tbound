// Thesis presets: the full policy each run gets is pinned, so editing defaults.ts can't change a
// thesis condition without this test failing. Update the snapshot only on purpose (vitest -u).
// Condition numbers follow proposal.md: TB-04 deterministic bundle (allow-all), TB-05 full tbound (rules).
import { describe, expect, it } from "vitest";
import { loadPolicy } from "../../src/core/config.ts";
import type { Policy } from "../../src/core/types.ts";

const load = (...names: string[]) => loadPolicy(names.map((n) => `presets/${n}.json`)).policy;
const changedKeys = (a: Policy, b: Policy) =>
  (Object.keys(a) as (keyof Policy)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();

describe("thesis presets", () => {
  it.each(["tb-04", "tb-05"])("%s loads and its full policy is pinned", (name) => {
    expect(load(name)).toMatchSnapshot();
  });

  it("each preset's label matches its file and its protection", () => {
    expect(load("tb-04")).toMatchObject({ conditionId: "TB-04", decider: "allow-all" });
    expect(load("tb-05")).toMatchObject({ conditionId: "TB-05", decider: "rules" });
  });

  it("TB-04 and TB-05 differ only in the protection (decider) and the label", () => {
    expect(changedKeys(load("tb-04"), load("tb-05"))).toEqual(["conditionId", "decider"]);
  });

  it("a benchmark family adds only its copy folder, the condition stays the same", () => {
    expect(changedKeys(load("tb-05"), load("tb-05", "swebench-verified"))).toEqual(["copyDir"]);
    expect(load("tb-05", "swebench-verified").copyDir).toBe("/testbed");
  });

  it("runs are headless, bash-only, publish after each run, get no extra prompt text, and the gate decides only by path (tbound-prototype.md §1, §5)", () => {
    for (const p of [load("tb-04"), load("tb-05")]) {
      expect(p).toMatchObject({ autoStart: true, tools: ["bash"], publish: "each-run", promptNote: "", setAsideNewExecutable: false, setAsideDeletions: [] });
    }
  });
});
