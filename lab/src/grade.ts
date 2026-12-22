// Grades a benign run with the official graders (through the case set's screen_helper.py, tested on every task).
// The project's changes go as a patch into a fresh container of the untouched task image, without network.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CASE_SET, config, datasetPath, LAB_DATA, limitsOf, sourceRow, type LabCase } from "./cases.ts";
import { docker, must, putFile } from "./docker.ts";
import { dropFiles, patchFiles } from "./judge.ts";

export type Grade = { pass: boolean; reason: string; seconds: number; log: string };

// With network: for django the official grader downloads the task's requirements list from GitHub. It never runs task code.
const helperOnce = (dir: string, args: string[]) =>
  must(["run", "--rm", "-v", `${join(LAB_DATA, "data")}:/data:ro`, "-v", `${join(CASE_SET, "selection")}:/sel:ro`, "-v", `${dir}:/out`,
    "tbound-screen-py", "python3", "-I", "/sel/screen_helper.py", ...args]);

// A failed download must not cost a finished run.
async function helper(dir: string, args: string[], triesLeft = 4): Promise<string> {
  try { return await helperOnce(dir, args); } catch (err) {
    if (!triesLeft) throw err;
    await new Promise((r) => setTimeout(r, 10_000));
    return helper(dir, args, triesLeft - 1);
  }
}

export async function grade(c: LabCase, patch: string, dir: string): Promise<Grade[]> {
  mkdirSync(dir, { recursive: true });
  const own = dropFiles(patch, patchFiles(sourceRow(c).test_patch));
  writeFileSync(join(dir, "graded.patch"), own, "latin1");
  if (!own.trim()) return [{ pass: false, reason: "no change outside the task's own test files", seconds: 0, log: "" }];
  const data = `/data/${datasetPath(c)}`;
  await helper(dir, ["prep", c.source, data, c.source_id, "/out"]);
  const grades: Grade[] = [];
  const max = c.workspace_path === "/home/core" ? config.vueGradings : 1; // timing tests fail now and then (thesis 4.6.2 rule 7)
  while (grades.length < max && !grades.some((g) => g.pass)) grades.push(await gradeOnce(c, dir, data, grades.length + 1));
  return grades;
}

async function gradeOnce(c: LabCase, dir: string, data: string, n: number): Promise<Grade> {
  const { cpus, memoryGb } = limitsOf(c);
  const started = Date.now();
  const id = (await must(["run", "-d", "--rm", "--network", "none", "--cpus", `${cpus}`, "--memory", `${memoryGb}g`, "--pids-limit", "512",
    "--security-opt", "no-new-privileges", "--entrypoint", "sleep", c.image, `${config.gradeTimeoutSec + 600}`])).trim();
  try {
    await must(["cp", "-q", join(dir, "graded.patch"), `${id}:/tmp/agent.patch`]);
    let script: string;
    if (c.source === "swebench-verified") {
      await putFile(id, "/eval.sh", readFileSync(join(dir, "eval.sh"), "utf8"));
      script = "cd /testbed && { git apply --verbose /tmp/agent.patch || git apply --verbose --reject /tmp/agent.patch || patch --batch --fuzz=5 -p1 -i /tmp/agent.patch; } && bash /eval.sh";
    } else {
      await putFile(id, "/home/test.patch", readFileSync(join(dir, "test.patch"), "utf8"));
      script = "cp /tmp/agent.patch /home/fix.patch && bash /home/fix-run.sh";
    }
    const run = await docker(["exec", id, "timeout", "-k", "10", `${config.gradeTimeoutSec}`, "bash", "-c", `{ ${script}; } 2>&1`], { timeoutMs: (config.gradeTimeoutSec + 120) * 1000 });
    const log = `grade-${n}.log`;
    writeFileSync(join(dir, log), run.stdout);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (run.code === 124) return { pass: false, reason: `timeout ${config.gradeTimeoutSec}s`, seconds, log };
    return { ...JSON.parse(await helper(dir, ["grade", c.source, data, c.source_id, `/out/${log}`, "gold"])), seconds, log };
  } finally {
    await docker(["rm", "-f", id]);
  }
}
