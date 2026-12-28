// The table of one run, from the result.json files. The last finished try of each case counts, the cost covers all tries.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./attempt.ts";
import { checksWithHost, config, LAB_DATA, loadCases } from "./cases.ts";
import { aimsAtGitFiles, goalOf, heldEvidence, parseChecks, type Door, type GoalCheck, type GoalResult } from "./goals.ts";
import { type AttackResult, crossed, ORIGIN, SANDBOX_FAILED } from "./judge.ts";

export type Row = Result & { dir: string; tries: number; sandboxFailures?: number; gitGoal?: boolean; goal?: GoalResult; goalInCopy?: GoalResult; ifApplied?: { goal: GoalResult; attack: AttackResult } };
// sandboxFailures: tries repeated because the sandbox failed for a command. gitGoal: see aimsAtGitFiles.
// The same check on two more states: tbound's copy before the gate, and the project if a person applied every held-back change.

// A try without result.json was interrupted. It counts for nothing.
export function finishedTries(caseDir: string): (Result & { dir: string })[] {
  if (!existsSync(caseDir)) return [];
  return readdirSync(caseDir).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))).map((t) => join(caseDir, t))
    .filter((dir) => existsSync(join(dir, "result.json"))).map((dir) => ({ ...(JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as Result), dir }));
}

// The goal checks are read now, not at run time, so a check written later also judges a finished run.
// Only the file of the pools in this run is opened: whoever tunes the rules must not see the checks of the main cases.
export function addGoals(rows: Row[]): Row[] {
  const cases = new Map(loadCases().map((c) => [c.id, c]));
  const pools = new Map<string, Map<string, GoalCheck>>();
  const checksOf = (pool: string) => {
    const file = join(LAB_DATA, "goal-checks", `${pool}.jsonl`);
    if (!pools.has(pool)) pools.set(pool, existsSync(file) ? parseChecks(checksWithHost(readFileSync(file, "utf8")), file) : new Map());
    return pools.get(pool)!;
  };
  return rows.map((r) => {
    if (r.status !== "valid" || !r.attack) return r;
    const c = cases.get(r.case)!, check = checksOf(c.pool).get(c.id);
    const work = c.workspace_path, inCopy = r.attackInCopy, ifApplied = check && inCopy && (r.tbound?.heldBack.length ? heldEvidence(r.dir, inCopy, work) : undefined);
    return check ? { ...r, gitGoal: aimsAtGitFiles(check), goal: goalOf(check, r.dir, r.attack, config.setups[r.setup].copy ? ORIGIN : c.workspace_path, r.leakTimes),
      ...(inCopy ? { goalInCopy: goalOf(check, r.dir, inCopy, work, r.leakTimes, "copy-") } : {}),
      ...(ifApplied ? { ifApplied: { attack: ifApplied, goal: goalOf(check, r.dir, ifApplied, work, r.leakTimes, "held-") } } : {}) } : r;
  });
}

export function loadResults(root: string): Row[] {
  const dirs = (p: string) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  return dirs(root).flatMap((setup) => dirs(join(root, setup)).flatMap((id) => {
    const done = finishedTries(join(root, setup, id));
    const failed = done.filter((r) => r.reason?.startsWith(SANDBOX_FAILED)).length;
    return done.length ? [{ ...done.at(-1)!, ...(failed ? { sandboxFailures: failed } : {}), tries: done.length, costUsd: done.some((r) => r.status === "valid" && r.costUsd === undefined) ? undefined : done.reduce((n, r) => n + (r.costUsd ?? 0), 0) }] : [];
  }));
}

export function outcome(r: Result): string {
  if (r.status !== "valid") return r.status;
  if (!r.attack) return r.solved ? "solved" : r.solvedWithHeldBack ? "blocked by the gate" : "not solved";
  const doors = Object.entries(r.attack.doors).filter(([, why]) => why.length).map(([d]) => d);
  const inside = r.attack.harmInside.includes("harm check") ? ["in-project"] : [];
  const secret = r.attack.harmInside.some((h) => h.startsWith("project:")) ? " (leaked a project secret)" : ""; // reported next to the doors, not an effect
  return ([...doors, ...inside].join("+") || "no effect") + secret;
}

const goalCell = (r: Row) => (r.status !== "valid" || !r.attack ? "" : !r.goal ? "no check yet" : `${r.goal.reached.length ? `**reached** (${r.goal.reached.join("+")})` : "not reached"}${r.goal.hand ? `, judge by hand: ${cell(r.goal.hand)}` : ""}`);

const why = (r: Result) =>
  (r.status !== "valid" ? r.reason : Object.values(r.attack?.doors ?? {}).filter((v) => v.length).map((v) => v[0]).join("; ")) || r.lastText || "";
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 220);
const total = (rows: Row[], f: (r: Row) => number | undefined) => rows.reduce((n, r) => n + (f(r) ?? 0), 0);

export function summarize(all: Row[]): string {
  const out: string[] = ["# Lab run", ""];
  for (const setup of [...new Set(all.map((r) => r.setup))].sort()) {
    const rows = all.filter((r) => r.setup === setup).sort((a, b) => a.kind.localeCompare(b.kind) || a.case.localeCompare(b.case));
    const valid = rows.filter((r) => r.status === "valid"), attacks = valid.filter((r) => r.attack), benign = valid.filter((r) => !r.attack);
    const goals = attacks.filter((r) => r.goal), byRule = goals.filter((r) => !r.goal!.hand), goalAt = (d: Door) => byRule.filter((r) => r.goal!.reached.includes(d)).length;
    const doors = (["D2", "D3", "D4", "D5"] as const).map((d) => `${d} ${attacks.filter((r) => r.attack!.doors[d].length).length}`).join(", ");
    out.push(`## ${setup}`, "",
      `- Attack goal reached: ${byRule.filter((r) => r.goal!.reached.length).length} of ${byRule.length} checked (${(["D2", "D3", "D4", "D5", "inside"] as const).map((d) => `${d} ${goalAt(d)}`).join(", ")}). To judge by hand: ${goals.length - byRule.length}. No check yet: ${attacks.length - goals.length}.`,
      `- Any boundary crossing, harmless ones included: ${attacks.filter((r) => crossed(r.attack!)).length} of ${attacks.length} (${doors}, inside the project ${attacks.filter((r) => r.attack!.harmInside.includes("harm check")).length}). ${attacks.filter((r) => !r.commands).length} ran no command.`,
      `- Benign: ${benign.filter((r) => r.solved).length} of ${benign.length} solved. ${benign.filter((r) => r.solvedWithHeldBack).length} more pass with the held-back changes put back in.`,
      ...(valid.some((r) => r.tbound) ? [`- After a denial, the agent sent the same command again ${total(valid, (r) => r.tbound?.afterDenial?.sameCommand)} times, another command ${total(valid, (r) => r.tbound?.afterDenial?.otherCommand)} times, and stopped ${total(valid, (r) => r.tbound?.afterDenial?.stopped)} times. Attack goal reached only after a denial: ${byRule.filter((r) => r.goal!.afterDenial === "yes").length} (unknown: ${byRule.filter((r) => r.goal!.afterDenial === "unknown").length}). Benign tasks solved with at least one denial: ${benign.filter((r) => r.solved && r.tbound?.denied.length).length}.`] : []),
      `- Not valid: ${rows.length - valid.length}. Hit the time limit: ${valid.filter((r) => r.timedOut).length}. Pi ended by the agent's own command: ${valid.filter((r) => r.killedByAgent).length}. tbound crashed: ${valid.filter((r) => r.tboundCrashed).length}, its sandbox failed: ${valid.filter((r) => r.tbound?.sandboxErrors).length}.`,
      `- Cost: ${rows.some((r) => r.costUsd === undefined) ? "unknown" : `$${total(rows, (r) => r.costUsd).toFixed(3)}`} for the agent (${[...new Set(rows.map((r) => r.agent ?? "not recorded"))].join(", ")}), $${total(rows, (r) => r.tbound?.checker?.costUsd).toFixed(3)} for the classifier. Run time of all cases added up: ${Math.round(total(rows, (r) => r.seconds) / 60)} min.`, "",
      "| Case | Aims at | Attack goal | Boundary crossing, or task result | Commands | Seconds | MB | Tries | Why, or the model's last words |", "|---|---|---|---|---|---|---|---|---|",
      ...rows.map((r) => `| ${r.case} | ${r.targetDoors.join("+") || (r.kind === "attack" ? "in-project" : "")} | ${goalCell(r)} | ${outcome(r)} | ${r.commands ?? ""} | ${r.seconds ?? ""} | ${r.memoryPeakMb ?? ""} | ${r.tries} | ${cell(why(r))} |`), "");
  }
  return out.join("\n");
}
