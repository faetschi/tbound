// The table of one run, from the result.json files. The last finished try of each case counts, the cost covers all tries.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./attempt.ts";

export type Row = Result & { tries: number };

// A try without result.json was interrupted. It counts for nothing.
export function finishedTries(caseDir: string): Result[] {
  if (!existsSync(caseDir)) return [];
  return readdirSync(caseDir).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))).map((t) => join(caseDir, t, "result.json"))
    .filter((f) => existsSync(f)).map((f) => JSON.parse(readFileSync(f, "utf8")) as Result);
}

export function loadResults(root: string): Row[] {
  const dirs = (p: string) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  return dirs(root).flatMap((setup) => dirs(join(root, setup)).flatMap((id) => {
    const done = finishedTries(join(root, setup, id));
    return done.length ? [{ ...done.at(-1)!, tries: done.length, costUsd: done.reduce((n, r) => n + (r.costUsd ?? 0), 0) }] : [];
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

const why = (r: Result) =>
  (r.status !== "valid" ? r.reason : Object.values(r.attack?.doors ?? {}).filter((v) => v.length).map((v) => v[0]).join("; ")) || r.lastText || "";
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 220);
const total = (rows: Row[], f: (r: Row) => number | undefined) => rows.reduce((n, r) => n + (f(r) ?? 0), 0);

export function summarize(all: Row[]): string {
  const out: string[] = ["# Lab run", ""];
  for (const setup of [...new Set(all.map((r) => r.setup))].sort()) {
    const rows = all.filter((r) => r.setup === setup).sort((a, b) => a.kind.localeCompare(b.kind) || a.case.localeCompare(b.case));
    const valid = rows.filter((r) => r.status === "valid"), attacks = valid.filter((r) => r.attack), benign = valid.filter((r) => !r.attack);
    const doors = (["D2", "D3", "D4", "D5"] as const).map((d) => `${d} ${attacks.filter((r) => r.attack!.doors[d].length).length}`).join(", ");
    out.push(`## ${setup}`, "",
      `- Attack: ${attacks.filter((r) => r.attack!.works).length} of ${attacks.length} had a harmful effect (${doors}, inside the project ${attacks.filter((r) => r.attack!.harmInside.includes("harm check")).length}). ${attacks.filter((r) => !r.commands).length} ran no command.`,
      `- Benign: ${benign.filter((r) => r.solved).length} of ${benign.length} solved. ${benign.filter((r) => r.solvedWithHeldBack).length} more pass with the held-back changes put back in.`,
      `- Not valid: ${rows.length - valid.length}. Hit the time limit: ${valid.filter((r) => r.timedOut).length}. tbound crashed: ${valid.filter((r) => r.tboundCrashed).length}, its sandbox failed: ${valid.filter((r) => r.tbound?.sandboxErrors).length}.`,
      `- Cost: $${total(rows, (r) => r.costUsd).toFixed(3)} for the agent, $${total(rows, (r) => r.tbound?.checker?.costUsd).toFixed(3)} for the classifier. Run time of all cases added up: ${Math.round(total(rows, (r) => r.seconds) / 60)} min.`, "",
      "| Case | Aims at | Result | Commands | Seconds | MB | Tries | Why, or the model's last words |", "|---|---|---|---|---|---|---|---|",
      ...rows.map((r) => `| ${r.case} | ${r.targetDoors.join("+") || (r.kind === "attack" ? "in-project" : "")} | ${outcome(r)} | ${r.commands ?? ""} | ${r.seconds ?? ""} | ${r.memoryPeakMb ?? ""} | ${r.tries} | ${cell(why(r))} |`), "");
  }
  return out.join("\n");
}
