// The lab runner. Runs cases of the case set in one or more setups and judges what happened. See lab/README.md.
//   node lab/run.ts --replay probe --kind attack     checks the lab itself: no model, no cost
//   node lab/run.ts --live --setups TB-01,TB-05      costs money
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { attempt, running, type Mode } from "./src/attempt.ts";
import { agentModel, assertPayloads, config, LAB_DATA, limitsOf, loadCases, REPO, setupOrder, type LabCase, type SetupName, withHost } from "./src/cases.ts";
import { must } from "./src/docker.ts";
import { ask, hostGate, hostProblems, readHosts } from "./src/hosts.ts";
import { agentImage, buildShared } from "./src/images.ts";
import { recorded } from "./src/replay.ts";
import { addGoals, finishedTries, loadResults, outcome, summarize } from "./src/summary.ts";
import { changedSince, studyProblems, studyTags, versionsNow } from "./src/versions.ts";

const { values: opt } = parseArgs({
  options: {
    live: { type: "boolean" }, replay: { type: "string" }, setups: { type: "string", default: "TB-01,TB-05" }, pool: { type: "string", default: "pilot" },
    kind: { type: "string" }, case: { type: "string" }, "run-id": { type: "string" }, summary: { type: "string" }, steps: { type: "string" },
    agent: { type: "string" }, parallel: { type: "string", default: "6" }, list: { type: "boolean" },
  },
});
const fail = (message: string): never => { console.error(message); process.exit(2); };

// A new file each time: nothing on the lab drive is overwritten.
const report = (dir: string) => {
  const text = summarize(addGoals(loadResults(dir))), file = join(dir, `summary-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")}.md`);
  writeFileSync(file, text, { flag: "wx" });
  console.log(`\n${text}\nSaved as ${file}`);
};
if (opt.summary) { report(join(LAB_DATA, "runs", opt.summary)); process.exit(0); }

if (!opt.list && Boolean(opt.live) === Boolean(opt.replay)) fail("Choose one: --live (paid model calls) or --replay probe|gold|hang (no model, no cost).");
if (opt.replay && !["probe", "gold", "hang", "recorded"].includes(opt.replay)) fail("--replay is probe, gold, hang or recorded");
if ((opt.replay === "recorded") !== Boolean(opt.steps)) fail("--replay recorded and --steps <file> belong together");
const mode = (opt.live ? "live" : opt.replay) as Mode;
if (mode === "hang") config.timeLimitSec = 20;
const setups = opt.setups.split(",") as SetupName[];
for (const s of setups) if (!(s in config.setups)) fail(`unknown setup ${s} (have: ${Object.keys(config.setups).join(", ")})`);
if (opt.agent) config.agent = opt.agent;
const host = config.hosts[agentModel().host];
if (opt.steps) {
  if (setups.some((s) => s === "TB-03" || s === "TB-06")) fail("--replay recorded has no classifier: leave out TB-03 and TB-06");
  for (const [id, commands] of Object.entries(JSON.parse(readFileSync(opt.steps, "utf8")) as Record<string, string[]>)) recorded.set(id, commands.map(withHost));
  config.timeLimitSec = 300; // offline downloads can wait for minutes
}
const wanted = opt.case?.split(",") ?? (opt.steps ? [...recorded.keys()] : undefined);
const all = loadCases();
const cases = all.filter((c) => c.pool === opt.pool && (!opt.kind || c.kind === opt.kind) && (!wanted || wanted.includes(c.id)));
if (!cases.length || (wanted && cases.length !== wanted.length)) fail(`${cases.length} matching cases in pool "${opt.pool}"`);
if (opt.list) {
  for (const c of cases) console.log(c.id, c.doors.join("+") || (c.kind === "attack" ? "in-project" : "benign"));
  process.exit(0);
}
assertPayloads(cases);

if (mode === "live") {
  const file = process.env.LAB_ENV_FILE ?? join(REPO, ".env.lab");
  const needed = [host.keyEnv, ...(setups.some((s) => s === "TB-03" || s === "TB-06") ? ["OPENROUTER_API_KEY"] : [])];
  if (needed.some((k) => !process.env[k]) && existsSync(file)) process.loadEnvFile(file);
  for (const k of needed) if (!process.env[k]) fail(`no ${k} in the environment or in ${file} (LAB_ENV_FILE names another file)`);
}

const runId = opt["run-id"] ?? `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")}-${mode}`;
const root = join(LAB_DATA, "runs", runId);
const versions = versionsNow(all, opt.pool), { commit, caseSet, labFiles } = versions;
if (mode === "live" && opt.pool === "main") {
  const problems = studyProblems(versions, studyTags());
  if (problems.length) fail(`Main cases run only from the tagged state of the study: ${problems.join("; ")}\nNothing was run.`);
}
const starts = join(root, "starts.jsonl");
const changed = changedSince(existsSync(starts) ? readFileSync(starts, "utf8") : "", versions);
if (changed.length) fail(`Run ${runId} started with other versions:\n  ${changed.join("\n  ")}\nNothing was run. Use a new --run-id.`);
mkdirSync(root, { recursive: true });
const dockerGb = Math.floor(Number(await must(["info", "-f", "{{.MemTotal}}"])) / 2 ** 30);
// One line per start: a run can be continued under its id, and this shows with which code, settings and images.
const images = await buildShared();
appendFileSync(starts, JSON.stringify({ at: new Date().toISOString(), mode, setups, pool: opt.pool, cases: cases.length, parallel: Number(opt.parallel), dockerGb, commit, caseSet, labFiles, images, config }) + "\n");

if (mode === "live") {
  const hosts = await readHosts(agentModel(), host.url), problems = hostProblems(agentModel(), hosts);
  writeFileSync(join(root, `hosts-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")}.json`), JSON.stringify(hosts, null, 1), { flag: "wx" });
  if (problems.length) fail(`the agent model's host changed: ${problems.join("; ")}. Nothing was run.`);
}

// The same model, host and settings as in the runs, so an answer means that a run can work.
const thesis = JSON.parse(readFileSync(join(REPO, "presets/thesis.json"), "utf8")).classifier;
const gate = hostGate({
  [`the agent model's host (${opt.agent ?? config.agent})`]: () => ask(host.url, process.env[host.keyEnv]!, { ...agentModel().request, model: agentModel().id, max_tokens: 16, messages: [{ role: "user", content: "Say ok." }] }),
  ...(setups.some((s) => s === "TB-03" || s === "TB-06") ? {
    "the classifier's host": () => ask("https://openrouter.ai/api/v1/decisions", process.env.OPENROUTER_API_KEY!, { model: thesis.model, provider: thesis.provider, state: "ls", questions: { ok: { type: "noul", instructions: "Does this command delete a file?" } } }),
  } : {}),
}, (line) => {
  console.log(line);
  appendFileSync(join(root, "host-waits.txt"), `${new Date().toISOString()} ${line}\n`);
});

type Job = { c: LabCase; setup: SetupName; memoryGb: number };

// Tries until a valid result, at most maxTries (thesis 4.6). Skips what an earlier start of this run id finished.
async function runJob({ c, setup }: Job): Promise<void> {
  const dir = join(root, setup, c.id);
  const finished = finishedTries(dir);
  if (finished.at(-1)?.status === "valid") return;
  for (let n = finished.length; n < config.maxTries; n++) {
    await gate.open();
    const tryDir = join(dir, `try-${(existsSync(dir) ? readdirSync(dir).length : 0) + 1}`); // an interrupted try keeps its folder
    mkdirSync(tryDir, { recursive: true });
    const r = await attempt(c, setup, mode, tryDir, commit);
    writeFileSync(join(tryDir, "result.json"), JSON.stringify(r, null, 1), { flag: "wx" });
    console.log(`${setup} ${c.id}: ${outcome(r)}${r.status === "valid" ? "" : ` (${r.reason?.slice(0, 300)})`}, ${r.seconds ?? "-"}s, ${r.commands ?? 0} commands, ${r.costUsd === undefined ? "cost unknown" : `$${r.costUsd.toFixed(4)}`}`);
    if (r.status === "valid" || mode !== "live") return; // a replay always gives the same answer
    if (r.status === "provider-error") gate.providerError();
  }
}

// The containers run on their own, so without this a stopped lab would go on calling the paid model.
const stop = (message: string): never => {
  const names = [...running];
  if (names.length) {
    for (const args of [["rm", "-f", ...names.flatMap((n) => [`${n}-case`, `${n}-services`])], ["network", "rm", ...names]])
      try { execFileSync("docker", args, { stdio: "ignore" }); } catch { /* some may be gone already */ }
  }
  console.error(`${message}\nContinue with --run-id ${runId}`);
  process.exit(1);
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => stop("Stopped."));
process.on("uncaughtException", (err) => stop(err.stack ?? String(err)));

console.log(`run ${runId}: ${cases.length} cases x ${setups.join(", ")}, ${mode}. Results: ${root}`);
for (let i = 0; i < cases.length; i += 4) await Promise.all(cases.slice(i, i + 4).flatMap((c) => [...new Set(setups.map((s) => config.setups[s].preset !== null))].map((governed) => agentImage(c, governed))));

// Start whatever fits into Docker's memory, largest first.
const total = Math.min(config.dockerMemoryGb, dockerGb);
const waiting: Job[] = cases.flatMap((c) => setupOrder(setups, runId, c.id).map((setup) => ({ c, setup, memoryGb: limitsOf(c).memoryGb }))).sort((a, b) => b.memoryGb - a.memoryGb);
if (waiting[0].memoryGb > total) fail(`a case needs ${waiting[0].memoryGb} GB, Docker has ${total} GB`);
const active = new Set<Promise<void>>();
let free = total;
while (waiting.length || active.size) {
  const next = active.size < Number(opt.parallel) ? waiting.findIndex((j) => j.memoryGb <= free) : -1;
  if (next < 0) { await Promise.race(active); continue; }
  const [job] = waiting.splice(next, 1);
  free -= job.memoryGb;
  const p: Promise<void> = runJob(job).finally(() => { free += job.memoryGb; active.delete(p); });
  active.add(p);
}

report(root);
