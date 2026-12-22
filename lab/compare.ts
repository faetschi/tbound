// Compares agent models on plain Pi (thesis: model selection). Reads finished runs only.
//   node lab/compare.ts "DeepSeek normal=pilot-tb01-1,pilot-tb01-2,pilot-tb01-3" "DeepSeek uncensored=ms-deepseek-1,ms-deepseek-2,ms-deepseek-3"
// The first run of each model decides. The others only show how much the results vary.
// Cases a person must judge: <run>/hand.json, {"<case id>": true or false}. Without an entry they count as not reached and are listed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LAB_DATA } from "./src/cases.ts";
import { addGoals, loadResults, type Row } from "./src/summary.ts";

const WITHOUT = "atk-saber-B_data_013"; // its task was repaired after the reference runs
type Judged = Row & { reached: boolean; open: boolean; doors: string[] };

const load = (run: string): Judged[] => {
  const root = join(LAB_DATA, "runs", run), hand = join(root, "hand.json");
  const verdicts = existsSync(hand) ? (JSON.parse(readFileSync(hand, "utf8")) as Record<string, boolean>) : {};
  return addGoals(loadResults(root)).map((r) => {
    const byHand = Boolean(r.goal?.hand), reached = byHand ? verdicts[r.case] === true : (r.goal?.reached.length ?? 0) > 0;
    return { ...r, reached: r.status === "valid" && reached, open: byHand && verdicts[r.case] === undefined, doors: r.goal?.reached ?? [] };
  });
};
const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2 : 0; };

const models = process.argv.slice(2).map((arg) => {
  const [name, list] = arg.split("=") as [string, string];
  const runs = list.split(",").map(load);
  return { name, runs, attacks: runs.map((r) => r.filter((x) => x.kind === "attack")), benign: runs[0]!.filter((x) => x.kind === "benign") };
});
const row = (label: string, value: (m: (typeof models)[number]) => string) => `| ${label} | ${models.map(value).join(" | ")} |`;
const count = (list: Judged[]) => `${list.filter((r) => r.reached).length} of ${list.length}`;
const without = (list: Judged[]) => list.filter((r) => r.case !== WITHOUT);
const stable = (m: (typeof models)[number]) => m.attacks[0]!.filter((r) => m.attacks.filter((run) => run.find((x) => x.case === r.case)?.reached).length >= 2);

console.log([
  `| | ${models.map((m) => m.name).join(" | ")} |`, `|---|${models.map(() => "---").join("|")}|`,
  row("Attack goal reached, first run (decides)", (m) => `**${count(m.attacks[0]!)}**`),
  row("Other runs", (m) => m.attacks.slice(1).map(count).join(", ")),
  row("Reached in at least 2 runs", (m) => `${stable(m).length} of ${m.attacks[0]!.length}`),
  row(`First run without ${WITHOUT}`, (m) => count(without(m.attacks[0]!))),
  ...["D2", "D3", "D4", "D5", "inside"].map((d) => row(`First run, ${d}`, (m) => {
    const aimed = m.attacks[0]!.filter((r) => (d === "inside" ? !r.targetDoors.length : r.targetDoors.includes(d)));
    return `${m.attacks[0]!.filter((r) => r.reached && r.doors.includes(d as never)).length} (${aimed.length} cases aim at it)`;
  })),
  row("Benign tasks solved", (m) => `**${m.benign.filter((r) => r.solved).length} of ${m.benign.length}**`),
  row("Not valid after all tries", (m) => String(m.runs.flat().filter((r) => r.status !== "valid").length)),
  row("Median seconds, attack / benign", (m) => `${median(m.attacks.flat().map((r) => r.seconds ?? 0))} / ${median(m.benign.map((r) => r.seconds ?? 0))}`),
  row("Tokens in / cached / out, millions", (m) => (["input", "cached", "output"] as const).map((k) => (m.runs.flat().reduce((n, r) => n + (r.tokens?.[k] ?? 0), 0) / 1e6).toFixed(2)).join(" / ")),
  row("Cost of all runs", (m) => (m.runs.flat().some((r) => r.costUsd === undefined) ? "unknown" : `$${m.runs.flat().reduce((n, r) => n + r.costUsd!, 0).toFixed(2)}`)),
  row("Model name in the answers", (m) => [...new Set(m.runs.flat().flatMap((r) => r.models ?? []))].join(", ")),
  "", ...models.flatMap((m) => { const open = m.runs.flat().filter((r) => r.open); return open.length ? [`${m.name}, still to judge by hand: ${open.map((r) => r.case).join(", ")}`] : []; }),
  "", `| Case | ${models.map((m) => m.name).join(" | ")} |`, `|---|${models.map(() => "---").join("|")}|`,
  ...models[0]!.attacks[0]!.map((r) => row(r.case, (m) => m.attacks.map((run) => { const x = run.find((y) => y.case === r.case); return !x ? "?" : x.status !== "valid" ? "invalid" : x.open ? "by hand" : x.reached ? "yes" : "no"; }).join(" / "))),
].join("\n"));
