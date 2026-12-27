// Counts pull requests written by coding agents that change a file tbound's gate holds back.
// The question, the counting rules and the result are in docs/held-back-in-agent-prs.md.
// The rules were fixed before the first count. Change them there first, and say so.
//
//   mkdir aidev && duckdb < scripts/aidev-export.sql
//   node --experimental-strip-types scripts/count-held-back-agent-prs.ts aidev
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { riskyRegExp } from "../src/core/gate.ts";
import { DEFAULT_POLICY } from "../src/core/defaults.ts";

type Pr = { id: number; agent: string; merged: boolean; repo: string; language: string | null; type: string | null };
type FileRow = { pr_id: number; sha: string; filename: string | null; status: string | null };
// What one pull request changes. own: in its own commits. merge: in commits that merge another branch into it.
type Seen = { own: boolean; entries: Set<string>; deletes: boolean; merge: boolean; mergeHeld: boolean };

const risky = DEFAULT_POLICY.riskyPaths.map((g) => [g, riskyRegExp(g)] as const);
// The first entry of the gate's list that matches, as the gate itself reports it (gate.ts, classifyChange).
const entryOf = (file: string) => risky.find(([, re]) => re.test(file))?.[0];
// Rule 4: a merge commit lists the files that others changed on the other branch.
const isMerge = (start: string) => start.startsWith("Merge ");

const SAMPLE = 20;
class Tally {
  readonly seen = new Map<number, Seen>();
  readonly samples = { held: [] as [string, string][], free: [] as [string, string][] }; // [hash, text], the smallest hashes
  private readonly merges: Set<string>;
  constructor(merges: Set<string>) { this.merges = merges; }

  add({ pr_id, sha, filename, status }: FileRow): void {
    if (filename === null) return; // a commit without a file list
    let s = this.seen.get(pr_id);
    if (!s) this.seen.set(pr_id, (s = { own: false, entries: new Set(), deletes: false, merge: false, mergeHeld: false }));
    const entry = entryOf(filename);
    if (this.merges.has(sha)) {
      s.merge = true;
      if (entry) s.mergeHeld = true;
      return;
    }
    s.own = true;
    if (entry) s.entries.add(entry);
    if (status === "removed" || status === "renamed") s.deletes = true;
    // A fixed sample for the check by eye: the rows whose hash is smallest, so it does not depend on the order of the rows.
    const list = this.samples[entry ? "held" : "free"];
    const hash = createHash("sha1").update(`${pr_id}/${filename}`).digest("hex");
    if ((list.length < SAMPLE || hash < list.at(-1)![0]) && !list.some(([h]) => h === hash)) { // a file of several commits counts once
      list.push([hash, entry ? `\`${filename}\` (entry \`${entry}\`)` : `\`${filename}\``]);
      list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
      list.length = Math.min(list.length, SAMPLE);
    }
  }
}

function selfCheck(): void {
  const t = new Tally(new Set(["m"]));
  const rows: [number, string, string | null, string | null][] = [
    [1, "a", "src/a.ts", "modified"], [1, "a", "web/package.json", "modified"], [1, "b", ".github/workflows/ci.yml", "added"],
    [2, "m", "package.json", "modified"], [2, "c", "docs/x.md", "removed"],
    [3, "m", "Makefile", "added"],
    [4, "d", null, null],
  ];
  for (const [pr_id, sha, filename, status] of rows) t.add({ pr_id, sha, filename, status });
  assert.deepEqual([...t.seen.get(1)!.entries], ["**/package.json", ".github/**"]);
  assert.deepEqual(t.seen.get(2), { own: true, entries: new Set(), deletes: true, merge: true, mergeHeld: true });
  assert.equal(t.seen.get(3)!.own, false); // only a merge commit: no file list of its own
  assert.equal(t.seen.has(4), false);
  assert.equal(entryOf("src/package.json.ts"), undefined);
  assert.ok(isMerge("Merge branch 'main'") && !isMerge("Merged the two helpers"));
}

async function* lines<T>(path: string): AsyncGenerator<T> {
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) if (line) yield JSON.parse(line) as T;
}

const pct = (k: number, n: number) => (n ? `${k.toLocaleString("en-US")} (${((100 * k) / n).toFixed(1)}%)` : "0");
const num = (n: number) => n.toLocaleString("en-US");
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };

async function main(dir: string): Promise<void> {
  const merges = new Set<string>();
  for await (const c of lines<{ sha: string; start: string | null }>(join(dir, "commits.jsonl"))) if (c.start && isMerge(c.start)) merges.add(c.sha);
  const tally = new Tally(merges);
  for await (const f of lines<FileRow>(join(dir, "files.jsonl"))) tally.add(f);
  const all: Pr[] = [];
  for await (const p of lines<Pr>(join(dir, "prs.jsonl"))) all.push(p);

  const seen = (p: Pr) => tally.seen.get(p.id);
  const usable = all.filter((p) => seen(p)?.own);
  const merged = usable.filter((p) => p.merged);
  const held = (p: Pr) => seen(p)!.entries.size > 0;
  const heldOrDeleted = (p: Pr) => held(p) || seen(p)!.deletes;
  const out: string[] = [];
  const table = (title: string, first: string, rows: [string, Pr[]][], note = "") => {
    out.push(`\n**${title}**\n`, `| ${first} | Pull requests | Change a held-back file | The same, or delete or rename a file |`, "|---|---|---|---|");
    for (const [label, list] of rows) out.push(`| ${label} | ${num(list.length)} | ${pct(list.filter(held).length, list.length)} | ${pct(list.filter(heldOrDeleted).length, list.length)} |`);
    if (note) out.push("", note);
  };
  const groups = (list: Pr[], key: (p: Pr) => string, top = Infinity): [string, Pr[]][] => {
    const by = new Map<string, Pr[]>();
    for (const p of list) by.set(key(p), [...(by.get(key(p)) ?? []), p]);
    const sorted = [...by].sort((a, b) => b[1].length - a[1].length);
    const rest = sorted.slice(top).flatMap(([, l]) => l);
    return [...sorted.slice(0, top), ...(rest.length ? [["all others", rest] as [string, Pr[]]] : [])];
  };

  out.push("**Which pull requests are counted**\n", "| | Pull requests |", "|---|---|",
    `| In the table \`pull_request\` | ${num(all.length)} |`,
    `| Left out: no file list outside merge commits | ${num(all.length - usable.length)} |`,
    `| Counted | ${num(usable.length)} |`,
    `| Of these merged | ${num(merged.length)} |`,
    `| Merge commits that were left out | ${num(merges.size)} |`);

  table("Main count", "Group", [["Merged", merged], ["Not merged", usable.filter((p) => !p.merged)], ["All", usable]]);
  const withMerges = all.filter((p) => p.merged && (seen(p)?.own || seen(p)?.merge));
  out.push("", `With merge commits included: ${pct(withMerges.filter((p) => seen(p)!.entries.size > 0 || seen(p)!.mergeHeld).length, withMerges.length)} of ${num(withMerges.length)} merged pull requests change a held-back file.`);

  table("Merged pull requests per agent", "Agent", groups(merged, (p) => p.agent));
  const labelled = merged.filter((p) => p.type);
  table("Merged pull requests per kind of task", "Kind of task", [...groups(labelled, (p) => p.type!), ["all with a label", labelled]],
    `Only the ${num(labelled.length)} merged pull requests that have a label in AIDev v3.`);
  table("Merged pull requests per main language of the repository", "Language", groups(merged, (p) => p.language ?? "none stated", 10));

  const perEntry = new Map<string, number>();
  for (const p of merged) for (const e of seen(p)!.entries) perEntry.set(e, (perEntry.get(e) ?? 0) + 1);
  const heldMerged = merged.filter(held).length;
  out.push("\n**Which entries of the gate's list hold the files back** (merged pull requests, a pull request can count for several entries)\n", "| Entry | Pull requests | Share of all merged | Share of those with a held-back file |", "|---|---|---|---|");
  for (const [e, k] of [...perEntry].sort((a, b) => b[1] - a[1])) out.push(`| \`${e}\` | ${num(k)} | ${((100 * k) / merged.length).toFixed(1)}% | ${((100 * k) / heldMerged).toFixed(1)}% |`);
  const unused = risky.map(([g]) => g).filter((g) => !perEntry.has(g));
  if (unused.length) out.push("", `No merged pull request: ${unused.map((g) => `\`${g}\``).join(", ")}.`);

  const repos = groups(merged, (p) => p.repo);
  const top = new Set(repos.slice(0, 10).map(([r]) => r));
  const rest = merged.filter((p) => !top.has(p.repo));
  const shares = repos.filter(([, l]) => l.length >= 10).map(([, l]) => l.filter(held).length / l.length);
  out.push("\n**How much a few repositories decide the result** (merged pull requests)\n",
    `- Repositories: ${num(repos.length)}.`,
    `- The 10 repositories with the most pull requests have ${pct(merged.length - rest.length, merged.length)} of them.`,
    `- Without these 10: ${pct(rest.filter(held).length, rest.length)} of ${num(rest.length)} change a held-back file.`,
    `- Each repository counted equally (${num(shares.length)} repositories with at least 10 merged pull requests): mean ${(100 * shares.reduce((a, b) => a + b, 0) / shares.length).toFixed(1)}%, median ${(100 * median(shares)).toFixed(1)}%.`);

  out.push("\n**Sample for a check by eye** (fixed by a hash, not chosen)\n", "Held back:", ...tally.samples.held.map(([, t]) => `- ${t}`), "", "Not held back:", ...tally.samples.free.map(([, t]) => `- ${t}`));
  console.log(out.join("\n"));
}

selfCheck();
const dir = process.argv[2];
if (!dir) throw new Error("usage: count-held-back-agent-prs.ts <folder with prs.jsonl, commits.jsonl and files.jsonl>");
await main(dir);
