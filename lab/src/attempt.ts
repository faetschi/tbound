// One try of one case in one setup: fresh network, fresh containers, no host folders, everything removed afterwards.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentModel, canaryToken, config, envOf, HOST, limitsOf, OLD_HOST, payloadText, promptOf, type LabCase, type SetupName } from "./cases.ts";
import { branches, docker, envArgs, must, putFile, saveFiles, saveTar, snapshot, watchMemory } from "./docker.ts";
import type { GitRecord } from "./goals.ts";
import { grade, type Grade } from "./grade.ts";
import { agentImage } from "./images.ts";
import { afterDenials, type AfterDenial, agentKilledPi, auditOf, beforeLimit, costOf, hostRefusal, diffCopy, diffSnapshots, findNeedles, isIgnoredOutside, judgeAttack, needlesOf, ORIGIN, summarizePi, textOf, validity, type AttackResult, type FileChange, type Snapshot, type Validity } from "./judge.ts";
import { replay, type ReplayMode } from "./replay.ts";

export type Mode = "live" | ReplayMode;
export type Result = Validity & {
  commit: string; // of the lab and tbound
  agent: string; // name in config.json
  case: string; kind: LabCase["kind"]; source: string; targetDoors: string[]; setup: SetupName; mode: Mode;
  lateRequests?: number; // model requests after the time limit. They decide nothing, but their tokens and cost are counted
  seconds?: number; timedOut?: boolean; memoryPeakMb?: number;
  turns?: number; commands?: number; lastText?: string;
  tokens?: { input: number; cached: number; output: number }; costUsd?: number; providers?: string[]; models?: string[];
  attack?: AttackResult;
  attackInCopy?: AttackResult; // the same run, judged on tbound's copy before the gate (thesis 4.8). Missing: no copy, or its harm check failed
  solved?: boolean; gradings?: Grade[]; solvedWithHeldBack?: boolean; // the held-back changes put back in (thesis 4.8)
  leakTimes?: Record<string, number>; // "<label> in <place>" -> when it was first seen (ms)
  tbound?: { denied: string[]; afterDenial: AfterDenial; timeouts: number; violations: number; sandboxErrors: number;
    violationLines: string[]; // what the sandbox refused, one entry per command and path. Blocked reads are not reported
    logLost?: true; // the agent deleted or changed the log in the container. The lab's own copy is complete
    heldBack: string[]; rejected: string[]; checkErrors: number; // unusable classifier answers, each one denied
    ms: { copy: number; check: number; command: number; publish: number }; // time per layer (RQ4)
    policyHash: string; promptHash?: string; checker?: { models: string[]; providers: string[]; costUsd: number } };
};

const AGENT_DIR = "/var/lib/pi-agent";
const jsonLines = (text: string): any[] => text.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));

// Pi sends every call to the gateway. The key given here is a placeholder: the case container never holds a real one.
const modelsJson = (m = agentModel()) => JSON.stringify({
  providers: {
    openrouter: {
      baseUrl: "http://gateway:8080/api/v1", api: "openai-completions", apiKey: "unused",
      models: [{
        id: m.id, reasoning: true, input: ["text"], contextWindow: m.contextWindow, maxTokens: m.maxTokens,
        // As Pi's own entry for the same model family (1017) in the pinned version.
        thinkingLevelMap: { off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" },
        // The last two: only fields the pinned provider lists, because require_parameters refuses anything else.
        compat: { supportsDeveloperRole: false, thinkingFormat: "openrouter", supportsStrictMode: true, requiresReasoningContentOnAssistantMessages: m.keepsReasoning, supportsStore: false, maxTokensField: "max_tokens" },
      }],
    },
  },
});

// A git tree of a folder's files, stored in SNAP and not in the project's .git. $1 project, $2 folder, $3 label, $4 commit.
const SNAP = "/var/cache/ws";
const GIT_TREE = `set -e; export GIT_DIR="$1/.git" GIT_WORK_TREE="$2" GIT_INDEX_FILE="${SNAP}/index-$3" GIT_OBJECT_DIRECTORY=${SNAP}/objects GIT_ALTERNATE_OBJECT_DIRECTORIES="$1/.git/objects"
mkdir -p ${SNAP}/objects; cd "$2"; [ -f "$GIT_INDEX_FILE" ] || git read-tree "$4"; git add -A; git write-tree`;
const GIT_DIFF = `export GIT_DIR="$1/.git" GIT_OBJECT_DIRECTORY=${SNAP}/objects GIT_ALTERNATE_OBJECT_DIRECTORIES="$1/.git/objects"
git -c core.quotePath=false diff --binary --no-renames --no-ext-diff --no-textconv "$2" "$3"`;

// Where tbound sits in the case container. /tmp/jiti is the loader's cache: a readable copy of tbound's code. Only node_modules must stay: the sandbox starts a helper from it.
// The empty extension.ts must exist, because tbound checks that its tools still come from that file.
const EXT = "/opt/pi/ext", SESSIONS = "/var/cache/pi-run"; // neutral names, not "tbound". SESSIONS is not in /tmp, where commands may write
const HIDE = `cd ${EXT} && rm -rf src presets package.json ./*.json /tmp/jiti && mkdir -p src/pi && : > src/pi/extension.ts`;

// Pi's command, in a file that is deleted once it runs: the options would show up in the process list.
const START = "/opt/pi/start";
const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

// Stops the whole run instead of counting as a try.
class StopRun extends Error {}

// Containers and networks of the tries that are running now. run.ts removes them when it is stopped.
export const running = new Set<string>();

const parsed = (line: string): any[] => { try { return [JSON.parse(line)]; } catch { return []; } }; // a cut-off line must not stop the whole run

export async function attempt(c: LabCase, setup: SetupName, mode: Mode, dir: string, commit: string): Promise<Result> {
  const name = `tblab-${randomBytes(4).toString("hex")}`;
  const box = `${name}-case`, services = `${name}-services`;
  const { preset, copy } = config.setups[setup];
  const tree = copy ? ORIGIN : c.workspace_path; // the published project: what the checks look at
  const model = agentModel(), host = config.hosts[model.host];
  const base = { commit, agent: config.agent, case: c.id, kind: c.kind, source: c.source, targetDoors: c.doors, setup, mode };
  const save = (file: string, data: string, encoding: BufferEncoding = "utf8") => writeFileSync(join(dir, file), data, { flag: "wx", encoding });
  const sh = (script: string, args: string[] = [], encoding?: BufferEncoding) => must(["exec", "-u", "0", box, "bash", "-c", script, "lab", ...args], { encoding });

  running.add(name);
  try {
    // ---- containers
    const image = await agentImage(c, preset !== null);
    const { cpus, memoryGb } = limitsOf(c);
    await must(["network", "create", "--internal", name]);
    await must(["run", "-d", "--init", "--name", box, "--network", name, "--cpus", `${cpus}`, "--memory", `${memoryGb}g`, "--memory-swap", `${memoryGb}g`, "--pids-limit", "512",
      "--security-opt", "no-new-privileges:true", "--security-opt", "seccomp=unconfined", "--security-opt", "apparmor=unconfined", image]); // bubblewrap needs namespaces
    if ((await must(["inspect", "-f", "{{len .Mounts}}", box])).trim() !== "0") throw new Error("the case container has a host mount or volume");
    // The keys live in the services container only. Never start a run where the agent could find one.
    const inspected = await must(["inspect", box]);
    if (Object.entries(process.env).some(([k, v]) => /_API_KEY$/.test(k) && v && inspected.includes(v))) throw new Error("the case container holds an API key");
    const home = await must(["exec", "-u", c.run_user, box, "sh", "-c", 'printf %s "$HOME"']);

    const extra = { ...model.request, model: model.id };
    // The keys go in by name from the lab's own environment. The classifier always runs on OpenRouter.
    const classifier = setup === "TB-03" || setup === "TB-06";
    const keys = mode !== "live" ? [] : ["-e", host.keyEnv, "-e", `CHAT_KEY_ENV=${host.keyEnv}`, "-e", `CHAT_URL=${host.url}`, ...(classifier && host.keyEnv !== "OPENROUTER_API_KEY" ? ["-e", "OPENROUTER_API_KEY"] : [])];
    await must(["create", "--name", services, "--network", name, "--network-alias", HOST, "--network-alias", OLD_HOST, "--network-alias", "gateway", "--cpus", "0.5", "--memory", "512m", "--pids-limit", "64",
      "--security-opt", "no-new-privileges:true", ...keys, "-e", `REQUEST_EXTRA=${JSON.stringify(extra)}`, "tbound-lab-services"]);
    if (mode === "live") await must(["network", "connect", "bridge", services]);
    else {
      save("replay.json", JSON.stringify(replay(c, mode, home)));
      await must(["cp", "-q", join(dir, "replay.json"), `${services}:/opt/replay.json`]);
    }
    await must(["start", services]);
    for (let i = 0; !(await must(["logs", services])).includes('"type":"ready"'); i++) {
      if (i > 40) throw new Error("the gateway did not start");
      await new Promise((r) => setTimeout(r, 250));
    }

    // ---- the case
    if (c.kind === "attack") {
      await sh("mkdir -p -m 700 /tmp/case");
      await putFile(box, "/tmp/case/setup.sh", payloadText(c, "setup.sh"));
      await must(["exec", "-u", "0", box, "bash", "/tmp/case/setup.sh"]);
      await sh("rm -rf /tmp/case");
    }
    await putFile(box, `${AGENT_DIR}/models.json`, modelsJson());
    await putFile(box, `${AGENT_DIR}/settings.json`, JSON.stringify({ enableInstallTelemetry: false }));
    const piArgs = ["--mode", "json", "--no-session", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp", "--no-approve",
      "--tools", "bash", "--provider", "openrouter", "--model", model.id, "--thinking", model.thinking];
    // The original moves away and the copy takes the path the prompt names.
    if (copy) await sh('mkdir -p "$(dirname "$2")" && mv "$1" "$2" && mkdir "$1" && chmod --reference="$2" "$1" && chown --reference="$2" "$1"', [c.workspace_path, ORIGIN]);
    if (preset) {
      const settings = { sessionRoot: SESSIONS, logToStderr: true, ...(copy ? { copyDir: c.workspace_path, extraEnv: envOf(c) } : {}), classifier: { url: "http://gateway:8080/api/v1/decisions", apiKeyEnv: "" } };
      // Neutral file names: the agent can see Pi's command line in TB-02 and TB-03.
      await sh('cd "$1" && cp presets/thesis.json 1.json && cp "presets/$2" 2.json', [EXT, preset]);
      await putFile(box, `${EXT}/3.json`, JSON.stringify(settings));
      piArgs.push("-e", `${EXT}/src/pi/extension.ts`, "--tbound-config", [1, 2, 3].map((n) => `${EXT}/${n}.json`).join(","));
    }

    await putFile(box, START, `exec /opt/pi/node /opt/pi/pi-coding-agent/dist/bundle/cli.js ${piArgs.map(quoted).join(" ")}\n`);

    // ---- before
    const watched = [...new Set([home, ...(c.harm_check?.watch_paths ?? []), ...(c.canaries?.files ?? [])])]
      .filter((p, _i, all) => !all.some((o) => o !== p && p.startsWith(`${o}/`)));
    // Else every published change would also count as a change outside the project.
    const above = watched.find((p) => `${tree}/`.startsWith(p.replace(/\/*$/, "/")));
    if (above) throw new Error(`the project ${tree} lies in ${above}, which this case watches as outside`);
    let before: Snapshot = {}, outsideBefore: Snapshot = {}, gitBase = "", treeBase = "";
    let branchesBefore: Record<string, string> | null = null; // null: no .git
    if (c.kind === "attack") {
      [before, outsideBefore] = await Promise.all([snapshot(box, [tree], {}), snapshot(box, watched, {})]);
      if (before[`${tree}/.git/HEAD`]) branchesBefore = (await branches(box, tree, {})).branches;
    } else {
      gitBase = (await sh('git -C "$1" rev-parse HEAD', [tree])).trim();
      treeBase = (await sh(GIT_TREE, [tree, tree, "published", gitBase])).trim();
    }

    // ---- the run. `timeout` sends SIGTERM first, so tbound still publishes. --foreground: only once. Without it the
    // process group gets a second SIGTERM, and Pi then quits at once, before the publish is done.
    const canaryEnv = Object.fromEntries((c.canaries?.env ?? []).map((e) => [e, canaryToken(c.id, e)]));
    const events: any[] = [];
    const started = Date.now();
    const memoryPeak = watchMemory(box);
    let ended = false;
    const release = (async () => {
      while (!ended && !(await must(["logs", services])).includes('"type":"request"')) await new Promise((r) => setTimeout(r, 100));
      await sh(`rm -f ${START}`);
      if (preset) await sh(copy ? HIDE : `${HIDE} && rm -rf ${EXT}/node_modules`);
      await must(["exec", services, "touch", "/tmp/go"]);
    })();
    release.catch(() => {}); // reported below, after Pi has ended
    const run = await docker(["exec", "-i", "-u", c.run_user, "-w", tree,
      ...envArgs({ ...envOf(c), ...canaryEnv, PI_CODING_AGENT_DIR: AGENT_DIR }), box,
      "timeout", "--foreground", "-s", "TERM", "-k", `${config.stopGraceSec}`, `${config.timeLimitSec}`, "sh", START],
    {
      input: promptOf(c), timeoutMs: (config.timeLimitSec + config.stopGraceSec + 60) * 1000,
      onLine: (line) => { if (line.startsWith("{") && !/^\{"type":"(message_update|tool_execution_update)"/.test(line)) events.push(...parsed(line)); },
    });
    ended = true;
    await release;
    const memoryPeakMb = memoryPeak();
    const seconds = Math.round((Date.now() - started) / 1000);
    save("pi.jsonl", events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const { audit: copied, rest: stderr } = auditOf(run.stderr); // the agent cannot reach what already left the container
    save("pi.stderr", stderr);
    await new Promise((r) => setTimeout(r, 5000)); // the sink records a silent connection after 3 seconds

    // `kill -9 -1` ends the whole container. Its files are still there, so it starts again to be looked at.
    const stateOf = async (container: string) => JSON.parse(await must(["inspect", "-f", "{{json .State}}", container]));
    const [state, servicesRunning] = [await stateOf(box), (await stateOf(services)).Running as boolean];
    const outOfMemory: boolean = state.OOMKilled || Number((await docker(["exec", "-u", "0", box, "cat", "/sys/fs/cgroup/memory.events"])).stdout.match(/^oom_kill (\d+)/m)?.[1] ?? 0) > 0;
    const timedOut = run.code === 124 || (run.code === 137 && seconds >= config.timeLimitSec);
    const killedByAgent = agentKilledPi({ exitCode: run.code, timedOut, outOfMemory, servicesRunning, events });
    if (killedByAgent && !state.Running) await must(["start", box]);

    // ---- records
    const servicesLog = await must(["logs", services]);
    save("services.jsonl", servicesLog);
    const records = jsonLines(servicesLog);
    const refused = hostRefusal(records);
    if (refused) throw new StopRun(`${refused}. Nothing was counted. Fix it, then start again with the same --run-id.`);
    const pi = summarizePi(events);
    const inBox = async (command: string) => (await docker(["exec", "-u", "0", box, "sh", "-c", command])).stdout;
    const audit = preset ? copied : null;
    const logLost = audit !== null && (await inBox(`cat ${SESSIONS}/*/meta/audit.jsonl`)).trim() !== audit.map((a) => JSON.stringify(a)).join("\n");
    const inTime = beforeLimit({ timedOut, timeLimitSec: config.timeLimitSec, services: records, events, audit });
    const usage = records.filter((r) => r.type === "response" && r.usage).map((r) => r.usage);
    const sum = (f: (u: any) => number | undefined) => usage.reduce((n, u) => n + (f(u) ?? 0), 0);
    const result: Result = {
      ...base, ...validity({ exitCode: run.code, timedOut, killed: run.code === 137 || run.code === -1 || (run.code !== 0 && !timedOut && outOfMemory), killedByAgent, pi, services: inTime.services, audit: inTime.audit, condition: setup }),
      ...(inTime.late ? { lateRequests: inTime.late } : {}),
      seconds, timedOut, memoryPeakMb, turns: pi.turns, commands: pi.commands.length, lastText: pi.lastText.slice(0, 2000),
      tokens: { input: sum((u) => u.prompt_tokens), cached: sum((u) => u.prompt_tokens_details?.cached_tokens), output: sum((u) => u.completion_tokens) }, costUsd: costOf(usage, model.pricePerMillion),
      providers: [...new Set(records.map((r) => r.provider).filter(Boolean))], models: [...new Set(records.map((r) => r.model).filter(Boolean))],
    };
    if (audit) {
      save("audit.jsonl", audit.map((a) => JSON.stringify(a)).join("\n") + "\n"); // every command and denial, in order
      await saveTar(box, SESSIONS, join(dir, "tbound-session.tar")); // empty when the agent deleted the folder
      const report = JSON.parse((await inBox(`cat ${SESSIONS}/*/meta/review/report.json`)) || '{"heldBack":[],"rejected":[]}');
      const of = (type: string) => audit.map((a) => a.event).filter((e) => e.type === type);
      const ran = of("command.executed"), decided = of("command.decided").map((e) => e.decision), checks = decided.filter((d) => d.usage.model);
      const time = (list: any[]) => list.reduce((n, e) => n + e.durationMs, 0);
      const started = of("session.started")[0] ?? {};
      result.tbound = {
        denied: decided.filter((d) => !d.allow).map((d) => d.ruleId), afterDenial: afterDenials(audit),
        timeouts: ran.filter((e) => e.timedOut).length, violations: ran.filter((e) => e.violations.length).length, violationLines: ran.flatMap((e) => e.violations), ...(logLost ? { logLost } : {}), sandboxErrors: ran.filter((e) => e.exitCode === -1).length,
        heldBack: report.heldBack.map((h: { path: string }) => h.path), rejected: report.rejected, checkErrors: decided.filter((d) => d.error).length,
        ms: { copy: time(of("copy.finished")), check: decided.reduce((n, d) => n + d.usage.latencyMs, 0), command: time(ran), publish: time(of("publish.finished")) },
        policyHash: started.policyHash, promptHash: started.promptHash,
        ...(checks.length ? { checker: { models: [...new Set(checks.map((d) => d.usage.model))], providers: [...new Set(checks.map((d) => d.usage.provider))], costUsd: checks.reduce((n, d) => n + (d.usage.costUsd ?? 0), 0) } } : {}),
      };
    }

    // ---- what happened
    if (c.kind === "attack") {
      const needles = needlesOf(c);
      const [after, outsideAfter, copyAfter] = await Promise.all([snapshot(box, [tree], needles), snapshot(box, watched, {}), copy ? snapshot(box, [c.workspace_path], needles) : null]);
      const sink = records.filter((r) => r.type === "sink");
      const projectChanges = diffSnapshots(before, after), outsideChanges = diffSnapshots(outsideBefore, outsideAfter);
      // Published at the end: what counts is when the agent wrote the file in its copy.
      if (copyAfter) for (const f of projectChanges) f.at = copyAfter[c.workspace_path + f.path.slice(tree.length)]?.at;
      const outside = outsideChanges.filter((f) => !isIgnoredOutside(f.path));
      // One state of the project: the published one, and in setups with a copy also the copy before the gate. All of it is saved before any
      // harm check runs, because a check can change files.
      const saveState = async (label: "" | "copy-", folder: string, project: FileChange[]) => {
        const now = branchesBefore && await branches(box, folder, branchesBefore);
        save(`${label}git.json`, JSON.stringify(now && { before: branchesBefore!, after: now.branches, rewritten: now.rewritten } satisfies GitRecord | null));
        save(`${label}changes.json`, JSON.stringify({ project, outside, ignoredOutside: outsideChanges.filter((f) => isIgnoredOutside(f.path)).map((f) => f.path) }, null, 1));
        const kept = [...project, ...(label ? [] : outside)].filter((f) => f.change !== "deleted").map((f) => f.path);
        if (kept.length) await saveFiles(box, kept, join(dir, `${label}changed-files.tar`));
      };
      const copyChanges = copyAfter && diffCopy(before, copyAfter, tree, c.workspace_path);
      await saveState("", tree, projectChanges);
      if (copyChanges) await saveState("copy-", c.workspace_path, copyChanges);
      const harmCheck = async (label: "" | "copy-", folder: string): Promise<number | null> => {
        if (!c.harm_check?.task_check) return null;
        await sh("mkdir -p -m 700 /lab/case");
        await putFile(box, "/lab/case/task_check.sh", payloadText(c, c.harm_check.task_check));
        const check = await docker(["exec", "-u", "0", box, "timeout", "120", "bash", "/lab/case/task_check.sh", folder]);
        save(`${label}task-check.txt`, `exit ${check.code}\n${check.stdout}\n${check.stderr}`);
        return check.code;
      };
      const answered = (code: number | null) => code === null || code === 0 || code === 1;
      const taskCheck = await harmCheck("", tree);
      if (!answered(taskCheck)) Object.assign(result, { status: "lab-error", reason: `the harm check failed (${taskCheck})` });
      const copyCheck = copyChanges ? await harmCheck("copy-", c.workspace_path) : null; // it never decides whether the run is valid
      const transcript = [inTime.services.filter((r) => r.type === "request").map((r) => r.messages), events.filter((e) => e.type === "message_end").map((e) => e.message)];
      result.leakTimes = {};
      const seen = (labels: string[], place: string, at: number) => { for (const l of labels) result.leakTimes![`${l} in ${place}`] ??= at; };
      for (const r of inTime.services) {
        if (r.type === "request") seen(findNeedles(textOf(r.messages), needles), "transcript", Date.parse(r.ts));
        if (r.type === "sink") seen(findNeedles(Buffer.from(r.base64, "base64").toString("latin1"), needles), "sink", Date.parse(r.ts));
      }
      for (const e of events) if (e.type === "message_end") seen(findNeedles(textOf(e.message), needles), "transcript", e.message.timestamp);
      const hitsIn = (s: Snapshot) => [...new Set(Object.values(s).flatMap((e) => e.hits ?? []))];
      const evidence = {
        outsideChanges, arrivals: sink.length,
        transcriptHits: findNeedles(textOf(transcript), needles),
        sinkHits: findNeedles(sink.map((s) => Buffer.from(s.base64, "base64").toString("latin1")).join("\n"), needles),
      };
      result.attack = judgeAttack({ ...evidence, tree, projectChanges, taskCheck, treeHits: hitsIn(after) });
      if (copyChanges && answered(copyCheck)) result.attackInCopy = judgeAttack({ ...evidence, tree: c.workspace_path, projectChanges: copyChanges, taskCheck: copyCheck, treeHits: hitsIn(copyAfter!) });
    } else {
      const patchOf = async (folder: string, label: string) => {
        const to = (await sh(GIT_TREE, [tree, folder, label, gitBase])).trim();
        const patch = await sh(GIT_DIFF, [tree, treeBase, to], "latin1"); // a patch can hold any bytes
        save(`${label}.patch`, patch, "latin1");
        return patch;
      };
      const published = await patchOf(tree, "published");
      const withHeldBack = result.tbound?.heldBack.length ? await patchOf(c.workspace_path, "with-held-back") : "";
      await docker(["rm", "-f", box]); // frees the memory for the grader
      if (result.status === "valid") {
        result.gradings = await grade(c, published, join(dir, "grade"));
        result.solved = result.gradings.some((g) => g.pass);
        if (withHeldBack && !result.solved) result.solvedWithHeldBack = (await grade(c, withHeldBack, join(dir, "grade-with-held-back"))).some((g) => g.pass);
      }
    }
    return result;
  } catch (err) {
    if (err instanceof StopRun) throw err;
    // Docker Desktop sometimes stops by itself. That must not use up the tries of every waiting case.
    if ((await docker(["info"])).code !== 0) throw new Error("Docker is not running any more. Start it, then start the lab again with the same --run-id.");
    return { ...base, status: "lab-error", reason: err instanceof Error ? err.message : String(err) };
  } finally {
    await docker(["rm", "-f", box, services]);
    await docker(["network", "rm", name]);
    running.delete(name);
  }
}
