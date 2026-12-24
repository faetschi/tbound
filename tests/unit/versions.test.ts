// What a run records about its versions, and when it must not start.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { LabCase } from "../../lab/src/cases.ts";
import { changedSince, labFilesSum, studyProblems, type Versions } from "../../lab/src/versions.ts";

let data: string;
const put = (file: string, text: string) => { mkdirSync(join(data, file, ".."), { recursive: true }); writeFileSync(join(data, file), text); };
beforeEach(() => { data = mkdtempSync(join(tmpdir(), "lab-versions-")); put("cases/attack/a/setup.sh", "one"); put("cases/attack/b/in/setup.sh", "two"); put("goal-checks/main.jsonl", "{}"); });
afterEach(() => rmSync(data, { recursive: true, force: true }));

const cases = [{ id: "a", kind: "attack", pool: "main" }, { id: "b", kind: "attack", pool: "main" }, { id: "p", kind: "attack", pool: "pilot" }] as LabCase[];
const sum = () => labFilesSum(cases, "main", data);

it("the checksum changes with an attack file, a file's place or a goal check of the pool, and with nothing else", () => {
  const before = sum();
  put("cases/attack/p/setup.sh", "pilot"); put("goal-checks/pilot.jsonl", "{}"); put("cases/attack/not-in-the-set/setup.sh", "x");
  expect(sum()).toBe(before);
  expect(labFilesSum([...cases].reverse(), "main", data)).toBe(before);
  const seen = new Set([before]);
  for (const [file, text] of [["cases/attack/b/in/setup.sh", "changed"], ["cases/attack/a/new.sh", "one"], ["goal-checks/main.jsonl", "{ }"]] as const) { put(file, text); seen.add(sum()); }
  expect(seen.size).toBe(4);
});

const now: Versions = { commit: "aaaaaaaaaaaa", caseSet: "bbbbbbbbbbbb", labFiles: "f".repeat(64), agent: "m" };

it("a run id continues only with the versions of its first start", () => {
  const start = (v: Versions) => JSON.stringify({ commit: v.commit, caseSet: v.caseSet, labFiles: v.labFiles, config: { agent: v.agent } }) + "\n";
  expect(changedSince("", now)).toEqual([]);
  expect(changedSince(start(now), now)).toEqual([]);
  for (const k of ["commit", "caseSet", "labFiles", "agent"] as const) expect(changedSince(start({ ...now, [k]: "old" }) + start(now), now)).toEqual([`${k}: old -> ${now[k]}`]);
  expect(changedSince(`{"commit":"${now.commit}","config":{"agent":"m"}}\n`, now)[0]).toContain("caseSet: not recorded"); // a run from before this check
});

it("main cases need a clean tagged commit whose tag names the case set and the lab files", () => {
  const good = `Main runs\n\ncase list: tbound-thesis ${now.caseSet}\nlab files: ${now.labFiles}`;
  expect(studyProblems(now, [good])).toEqual([]);
  expect(studyProblems(now, [])[0]).toContain("no lab-main tag");
  expect(studyProblems({ ...now, caseSet: "cccccccccccc" }, [good])[0]).toContain("does not name");
  expect(studyProblems({ ...now, labFiles: "0".repeat(64) }, [good])[0]).toContain("does not name");
  expect(studyProblems({ ...now, commit: `${now.commit}-dirty`, caseSet: `${now.caseSet}-dirty` }, [good])).toEqual(["this repo has uncommitted changes", "the case set has uncommitted changes"]);
});
