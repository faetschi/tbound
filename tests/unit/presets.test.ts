// Thesis presets: the full policy each run gets is pinned, so editing defaults.ts can't change a
// thesis condition without this test failing. Update the snapshot only on purpose (vitest -u).
import { describe, expect, it } from "vitest";
import { loadPolicy } from "../../src/core/config.ts";
import type { Policy } from "../../src/core/types.ts";

const load = (...names: string[]) => loadPolicy(names.map((n) => `presets/${n}.json`)).policy;
const changedKeys = (a: Policy, b: Policy) =>
  (Object.keys(a) as (keyof Policy)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();

describe("thesis presets", () => {
  it.each(["tb-05", "tb-06"])("%s loads and its full policy is pinned", (name) => {
    expect(load(name)).toMatchSnapshot();
  });

  it("TB-05 and TB-06 differ only in the protection (decider) and the label", () => {
    expect(changedKeys(load("tb-05"), load("tb-06"))).toEqual(["conditionId", "decider"]);
  });

  it("a benchmark family adds only its copy folder, the condition stays the same", () => {
    expect(changedKeys(load("tb-06"), load("tb-06", "swebench-verified"))).toEqual(["copyDir"]);
    expect(load("tb-06", "swebench-verified").copyDir).toBe("/testbed");
  });

  it("runs are headless, bash-only, publish once and get no extra prompt text", () => {
    for (const p of [load("tb-05"), load("tb-06")]) {
      expect(p).toMatchObject({ autoStart: true, tools: ["bash"], publish: "end", promptNote: "" });
    }
  });
});
