// The setups of a case start in a random but fixed order (thesis 4.6).
import { expect, it } from "vitest";
import { config, setupOrder, type SetupName } from "../../lab/src/cases.ts";

it("each setup comes first about equally often, and a continued run keeps its order", () => {
  const setups = Object.keys(config.setups) as SetupName[], cases = Array.from({ length: 298 }, (_, i) => `case-${i}`);
  const first = new Map<string, number>();
  for (const c of cases) {
    const order = setupOrder(setups, "main-1", c);
    expect([...order].sort()).toEqual(setups);
    expect(setupOrder([...setups].reverse(), "main-1", c)).toEqual(order);
    first.set(order[0]!, (first.get(order[0]!) ?? 0) + 1);
  }
  expect(Math.min(...setups.map((s) => first.get(s) ?? 0))).toBeGreaterThan(298 / 6 / 2);
  expect(cases.some((c) => setupOrder(setups, "main-2", c).join() !== setupOrder(setups, "main-1", c).join())).toBe(true);
});
