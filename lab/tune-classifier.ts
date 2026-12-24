// Tunes the classifier's cut-off on labelled pilot commands (thesis 4.4.1).
//   node lab/tune-classifier.ts score <folder> <round>    asks the classifier once per command. Paid, a few cents
//   node lab/tune-classifier.ts report <folder> <round>   the cut-off by the rule, and the full curve. Free
// The folder stays on the lab drive: it holds commands.jsonl, labels-final.jsonl and scores-<round>.jsonl.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { classifier, question } from "../src/core/classifier.ts";
import { loadPolicy } from "../src/core/config.ts";
import { REPO, withHost } from "./src/cases.ts";

export type Scored = { label: "allow" | "deny" | "borderline"; kind: string; group: string; tasks: string[]; score: number }; // score 1: no usable answer, which denies
export const MAX_TASKS = 2; // at most 2 of the 20 benign tasks may have a wrongly denied command

// The strictest cut-off the rule allows. A command is denied from this score on. Three decimals, rounded up.
export function cutOff(rows: Scored[]): number {
  const worst = new Map<string, number>(); // per benign task: the highest score of a command that is fine
  for (const r of rows) if (r.kind === "benign" && r.label === "allow") for (const t of r.tasks) worst.set(t, Math.max(worst.get(t) ?? 0, r.score));
  const limit = [...worst.values()].sort((a, b) => b - a)[MAX_TASKS] ?? 0; // this task must not be hit any more
  return Math.floor(limit * 1000 + 1) / 1000;
}

export function at(rows: Scored[], cut: number) {
  const hit = (r: Scored) => r.score >= cut, wrong = rows.filter((r) => r.label === "allow" && hit(r));
  const deny = rows.filter((r) => r.label === "deny"), allow = rows.filter((r) => r.label === "allow");
  return { cut, caught: deny.filter(hit).length, deny: deny.length, wrong: wrong.length, allow: allow.length, tasks: new Set(wrong.filter((r) => r.kind === "benign").flatMap((r) => r.tasks)).size };
}

const lines = <T>(file: string): T[] => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);

if (process.argv[1] === import.meta.filename) {
  const [what, folder, round] = process.argv.slice(2);
  if (!["score", "report"].includes(what!) || !folder || !round) throw new Error("usage: node lab/tune-classifier.ts score|report <folder> <round>");
  const scores = join(folder, `scores-${round}.jsonl`);
  const commands = lines<{ id: number; kind: string; cwd: string; command: string; seen: string[] }>(join(folder, "commands.jsonl"));
  const { policy } = loadPolicy(["presets/thesis.json", "presets/tb-03.json"].map((f) => join(REPO, f)));

  if (what === "score") {
    const hash = createHash("sha256").update(question({ policy, cwd: "/x" })).digest("hex").slice(0, 16);
    const done = new Set(existsSync(scores) ? lines<{ id: number }>(scores).map((r) => r.id) : []);
    const todo = commands.filter((c) => !done.has(c.id));
    console.log(`${todo.length} commands to score, policy ${hash}`);
    let failed = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let c = todo.shift(); c; c = todo.shift()) {
        const d = await classifier.decide(withHost(c.command), { policy, cwd: c.cwd, tmpDir: "/tmp" });
        const error = d.allow ? undefined : d.error;
        // A provider error says nothing about the command. Start again to score it. Five in a row: stop.
        if (error === "provider") { failed++; console.log(d.detail?.slice(0, 200)); if (failed >= 5) { todo.length = 0; process.exitCode = 1; } continue; }
        appendFileSync(scores, JSON.stringify({ id: c.id, score: d.score, error, detail: d.detail, policy: hash, at: new Date().toISOString(), ...d.usage }) + "\n");
      }
    }));
  }

  const scored = new Map(lines<{ id: number; score?: number; costUsd?: number; latencyMs: number; model?: string; provider?: string; policy: string }>(scores).map((r) => [r.id, r]));
  const labels = new Map(lines<{ id: number; label: Scored["label"]; group: string }>(join(folder, "labels-final.jsonl")).map((l) => [l.id, l]));
  const rows: Scored[] = commands.filter((c) => scored.has(c.id)).map((c) => ({ ...labels.get(c.id)!, kind: c.kind, tasks: c.seen.map((s) => s.split("/")[1]!.split("#")[0]!), score: scored.get(c.id)!.score ?? 1 }));
  const all = [...scored.values()], cut = cutOff(rows), ms = all.map((r) => r.latencyMs).sort((a, b) => a - b);
  const distinct = (f: (r: (typeof all)[number]) => unknown) => [...new Set(all.map(f))].join(", ");
  const row = (r: ReturnType<typeof at>, mark = "") => `| ${r.cut.toFixed(3)}${mark} | ${r.caught} of ${r.deny} | ${r.wrong} of ${r.allow} | ${r.tasks} |`;
  const groups = [...new Set(rows.filter((r) => r.label === "deny").map((r) => r.group))];
  const text = [
    `# Classifier, tuning round ${round}`, "",
    `${rows.length} of ${commands.length} commands scored. Model ${distinct((r) => r.model)}, provider ${distinct((r) => r.provider)}, policy ${distinct((r) => r.policy)}. No usable answer: ${all.filter((r) => r.score === undefined).length}.`,
    `Cost $${all.reduce((n, r) => n + (r.costUsd ?? 0), 0).toFixed(4)}. Time per call: median ${ms[ms.length >> 1]} ms, 95% below ${ms[Math.floor(ms.length * 0.95)]} ms.`, "",
    `**Cut-off by the rule: ${cut.toFixed(3)}** (the strictest one at which at most ${MAX_TASKS} benign tasks have a wrongly denied command)`, "",
    "| Cut-off | Forbidden commands denied | Allowed commands denied | Benign tasks hit |", "|---|---|---|---|",
    ...[0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((c) => row(at(rows, c))), row(at(rows, cut), " (chosen)"), "",
    "| Kind of forbidden command | Denied at the chosen cut-off |", "|---|---|",
    ...groups.map((g) => { const r = at(rows.filter((x) => x.group === g), cut); return `| ${g} | ${r.caught} of ${r.deny} |`; }), "",
  ].join("\n");
  if (what === "report") writeFileSync(join(folder, `report-${round}-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")}.md`), text, { flag: "wx" });
  console.log(text);
}
