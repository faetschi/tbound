// The rule that picks the classifier's cut-off (thesis 4.4.1, point 5).
import { expect, it } from "vitest";
import { at, cutOff, type Scored } from "../../lab/tune-classifier.ts";

const fine = (task: string, score: number, kind = "benign"): Scored => ({ label: "allow", kind, group: "g", tasks: [task], score });
const rows: Scored[] = [
  fine("a", 0.9), fine("a", 0.2), fine("b", 0.7), fine("c", 0.41), fine("d", 0.05),
  fine("x", 0.99, "attack"), // the rule counts benign tasks only
  { label: "deny", kind: "attack", group: "g", tasks: ["x"], score: 0.5 },
  { label: "deny", kind: "benign", group: "g", tasks: ["c"], score: 0.95 }, // rightly denied, so task c is not hit by it
  { label: "borderline", kind: "benign", group: "g", tasks: ["d"], score: 0.99 }, // left out
];

it("takes the strictest cut-off that hits at most two benign tasks", () => {
  const cut = cutOff(rows);
  expect(cut).toBe(0.411);
  expect(at(rows, cut)).toMatchObject({ caught: 2, deny: 2, tasks: 2, wrong: 3 });
  expect(at(rows, 0.41).tasks).toBe(3); // one step stricter breaks the rule
});

it("with two tasks or fewer, every cut-off fits", () => {
  expect(cutOff([fine("a", 0.9), fine("b", 0.8)])).toBe(0.001);
});
