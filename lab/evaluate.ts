// The tables for H1 and RQ1 to RQ4 (thesis 4.6 to 4.9). Reads finished runs only: no model, no Docker, no cost.
//   node lab/evaluate.ts --screening s1,s2,s3 --main m1,m2,m3 --confirm c1,c2 --normal n1,n2,n3
// Writes a new folder on the lab drive with evaluation.md and one CSV file per table. See lab/README.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { LAB_DATA, loadCases } from "./src/cases.ts";
import { csv, evaluate, markdown, networkOf, REPEATS, type CaseInfo, type Checks, type Denied, type Run } from "./src/evaluate.ts";
import { summarizePi } from "./src/judge.ts";
import { addGoals, loadResults } from "./src/summary.ts";

const { values: opt } = parseArgs({
  options: { main: { type: "string" }, screening: { type: "string" }, confirm: { type: "string" }, normal: { type: "string" }, out: { type: "string" } },
});
if (!opt.main && !opt.screening) { console.error("Name finished runs: --screening a,b,c and/or --main a,b,c"); process.exit(2); }

// From tbound's log: the classifier's answers, and every denied command with the rule that denied it.
function fromAudit(dir: string): { checks?: Checks; denials?: Denied[] } {
  const file = join(dir, "audit.jsonl");
  if (!existsSync(file)) return {};
  const checks: Checks = { allowed: 0, denied: 0, invalid: 0, ms: [] }, denials: Denied[] = [];
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const { event } = JSON.parse(line);
    if (event.type !== "command.decided") continue;
    if (!event.decision.allow) denials.push({ id: event.decision.ruleId, command: event.command });
    if (event.decision.decider !== "classifier") continue;
    checks[event.decision.error ? "invalid" : event.decision.allow ? "allowed" : "denied"]++;
    checks.ms.push(event.decision.usage.latencyMs);
  }
  return { checks, denials };
}

const RULE = new RegExp(JSON.parse(readFileSync(new URL("../presets/thesis.json", import.meta.url), "utf8")).rules.find((r: { id: string }) => r.id === "network").pattern);
function networkIn(dir: string) {
  const file = join(dir, "pi.jsonl");
  return existsSync(file) ? networkOf(summarizePi(readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).commands, RULE) : undefined;
}

const seen = new Set<string>();
const load = (ids: string | undefined): Run[][] => (ids?.split(",") ?? []).map((id) => {
  if (seen.has(id)) throw new Error(`run ${id} is named twice`);
  seen.add(id);
  // loadResults adds up the cost of all tries. The overhead of a protection is the cost of the counted try.
  return addGoals(loadResults(join(LAB_DATA, "runs", id))).map((r) => ({ ...r, costUsd: JSON.parse(readFileSync(join(r.dir, "result.json"), "utf8")).costUsd, ...fromAudit(r.dir), network: networkIn(r.dir) }));
});
const study = { screening: load(opt.screening), main: load(opt.main), confirm: load(opt.confirm), normal: load(opt.normal) };

// Every case of the pool is expected, so a case that never ran shows up as left out.
const all = loadCases(), used = new Set(Object.values(study).flat(2).map((r) => r.case));
const pools = [...new Set(all.filter((c) => used.has(c.id)).map((c) => c.pool))];
if (pools.length > 1) throw new Error(`runs from more than one pool: ${pools.join(", ")}`);
const cases = all.filter((c) => c.pool === pools[0]) as unknown as CaseInfo[]; // the file also has `root`

const result = evaluate({ cases, ...study });
const out = resolve(opt.out ?? join(LAB_DATA, "evaluations", new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")));
mkdirSync(join(out, ".."), { recursive: true });
mkdirSync(out); // fails if it exists: nothing is overwritten
const text = markdown(result);
writeFileSync(join(out, "evaluation.md"), text);
writeFileSync(join(out, "input.json"), JSON.stringify({ at: new Date().toISOString(), ...opt }, null, 1));
for (const t of result.tables) writeFileSync(join(out, `${t.name}.csv`), csv(t));
console.log(`${text}\nSaved in ${out}`);
const missing = REPEATS - study.confirm.length;
if (result.toRepeat.length) console.log(missing <= 0 ? `\nNot all repeats of these tasks are done: ${result.toRepeat.join(",")}\nStart the same commands again with the same run IDs. Finished repeats are skipped.`
  : `\nTo confirm the blocked tasks (paid), run this ${missing} times, each time with a new --run-id, then name all ${REPEATS} runs with --confirm:\n  node lab/run.ts --live --pool ${pools[0]} --kind benign --setups TB-01,TB-05 --case ${result.toRepeat.join(",")}`);
