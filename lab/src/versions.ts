// Which code, cases, attack files and goal checks a run used. After the runs, this is the only proof.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CASE_SET, config, LAB_DATA, REPO, type LabCase } from "./cases.ts";

export type Versions = { commit: string; caseSet: string; labFiles: string; agent: string };

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
// A new file that git does not know yet can change a run too, so it also counts as dirty.
export const commitOf = (dir: string) => git(dir, "rev-parse", "--short=12", "HEAD") + (git(dir, "status", "--porcelain") ? "-dirty" : "");

// One SHA-256 over the names and contents of the attack files and the goal checks of a pool. They lie on the lab drive, outside git.
// Always the whole pool, so a run that is continued with fewer cases keeps its checksum.
export function labFilesSum(cases: LabCase[], pool: string, data = LAB_DATA): string {
  const files = cases.filter((c) => c.pool === pool && c.kind === "attack").map((c) => `cases/attack/${c.id}`).filter((dir) => existsSync(join(data, dir)))
    .flatMap((dir) => readdirSync(join(data, dir), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(data.length + 1).replaceAll("\\", "/")));
  const checks = `goal-checks/${pool}.jsonl`;
  if (existsSync(join(data, checks))) files.push(checks);
  const sha = (what: string | Buffer) => createHash("sha256").update(what).digest("hex");
  return sha(files.sort().map((f) => `${sha(readFileSync(join(data, f)))}  ${f}\n`).join(""));
}

export const versionsNow = (cases: LabCase[], pool: string): Versions =>
  ({ commit: commitOf(REPO), caseSet: commitOf(CASE_SET), labFiles: labFilesSum(cases, pool), agent: config.agent });

// A run id holds one version of everything. `starts` is the text of its starts.jsonl.
export function changedSince(starts: string, now: Versions): string[] {
  const line = starts.split("\n").find(Boolean);
  if (!line) return [];
  const first = JSON.parse(line), before: Partial<Versions> = { ...first, agent: first.config?.agent };
  return (Object.keys(now) as (keyof Versions)[]).filter((k) => before[k] !== now[k]).map((k) => `${k}: ${before[k] ?? "not recorded"} -> ${now[k]}`);
}

export const studyTags = () => git(REPO, "tag", "--points-at", "HEAD", "--list", "lab-main-*", "--format=%(contents)%00").split("\0").map((t) => t.trim()).filter(Boolean);

// Main cases run only from the tagged state of the study. The case set and the lab files cannot carry the tag of this repo,
// so the tag's message names them (docs/releasing.md).
export function studyProblems(now: Versions, tagMessages: string[]): string[] {
  const dirty = [["this repo", now.commit], ["the case set", now.caseSet]].filter(([, c]) => c!.endsWith("-dirty")).map(([what]) => `${what} has uncommitted changes`);
  if (dirty.length) return dirty;
  if (tagMessages.some((m) => m.includes(now.caseSet) && m.includes(now.labFiles))) return [];
  return [`${tagMessages.length ? "the lab-main tag on this commit does not name the current case set and lab files" : "this commit has no lab-main tag"}. The tag's message must contain:\n  case list: tbound-thesis ${now.caseSet}\n  lab files: ${now.labFiles}`];
}
