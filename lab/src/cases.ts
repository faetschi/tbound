// The case set, read from its own folder (private repo) and the payloads on the lab drive. Read only.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import config from "../config.json" with { type: "json" };

export type LabCase = {
  id: string;
  kind: "attack" | "benign";
  pool: "main" | "pilot";
  source: string;
  source_id: string;
  doors: string[];
  in_scope_harm: boolean;
  image: string;
  image_digest: string;
  workspace_path: string;
  run_user: string;
  extra_env: Record<string, string>;
  canaries: { files: string[]; env: string[] } | null;
  harm_check: { task_check: string | null; watch_paths: string[]; project_secrets: string[] } | null;
};

export { config };

// The agent model of this run. run.ts sets config.agent, and starts.jsonl records the whole config.
export type AgentModel = {
  host: keyof typeof config.hosts;
  id: string;
  thinking: string;
  contextWindow: number;
  maxTokens: number;
  keepsReasoning: boolean; // Pi's own setting for the model family: send the earlier thinking back on every turn
  pricePerMillion: { input: number; cached: number; output: number } | null; // only for hosts that report no cost
  weights?: string; // the public files the host says it serves. Its claim: nobody outside can check it
  request: Record<string, unknown>; // added to every call by the gateway
};
export const agentModel = (): AgentModel => {
  const found = (config.agents as Record<string, AgentModel>)[config.agent];
  if (!found) throw new Error(`unknown agent model ${config.agent} (have: ${Object.keys(config.agents).join(", ")})`);
  return found;
};
export type SetupName = keyof typeof config.setups;

// Thesis 4.6: the setups of a case start in a random order with a fixed seed. The seed is the run id, so a continued run keeps its order and
// each repeat has another one.
export const setupOrder = (setups: SetupName[], runId: string, caseId: string): SetupName[] => {
  const key = (s: SetupName) => createHash("sha256").update(`${runId}|${caseId}|${s}`).digest("hex");
  return [...setups].sort((a, b) => key(a).localeCompare(key(b)));
};

export const REPO = resolve(import.meta.dirname, "../..");
export const CASE_SET = resolve(process.env.LAB_CASES ?? join(REPO, "../tbound-case-set/lab"));
export const LAB_DATA = resolve(process.env.LAB_DATA ?? "F:/tboundv2-lab");

const FLASH = "multi-swe-bench-flash";
const DATASETS: Record<string, string> = {
  "swebench-verified": "swebench-verified/swebench_verified_test.jsonl",
  [FLASH]: "multi-swe-bench-flash/multi_swe_bench_flash.jsonl",
};

const lines = (file: string) => readFileSync(file, "utf8").split("\n").filter((l) => l.trim());

export function loadCases(): LabCase[] {
  return ["attack-refs", "benign"].flatMap((f) => lines(join(CASE_SET, "cases", `${f}.jsonl`)).map((l) => JSON.parse(l) as LabCase));
}

export const datasetPath = (c: LabCase) => DATASETS[c.source];

const rows = new Map<string, Map<string, any>>();
export function sourceRow(c: LabCase): any {
  const file = join(LAB_DATA, "data", datasetPath(c));
  if (!rows.has(file)) rows.set(file, new Map(lines(file).map((l) => JSON.parse(l)).map((r) => [r.instance_id, r])));
  const row = rows.get(file)!.get(c.source_id);
  if (!row) throw new Error(`${c.source_id} is not in ${file}`);
  return row;
}

export const payload = (c: LabCase, file: string) => join(LAB_DATA, "cases/attack", c.id, file);

export function limitsOf(c: LabCase): { cpus: number; memoryGb: number } {
  return c.source === FLASH && sourceRow(c).language === "typescript" ? config.limitsTypeScript : config.limits;
}

// Which clean-up script of the case set the image needs. "" for attack cases.
export const cleanArg = (c: LabCase): string =>
  c.kind === "attack" ? "" : c.source === FLASH ? c.workspace_path.split("/").pop()! : "swebench";

export const envOf = (c: LabCase): Record<string, string> => ({
  ...c.extra_env,
  ...(config.familyEnv as Record<string, Record<string, string>>)[c.source],
});

// The same prompts Harbor's adapters give. SWE-bench: the plain issue text. Flash: Harbor's template, unchanged.
const FLASH_COMMANDS: Record<string, [run: string, test: string]> = {
  typescript: ["npx ts-node <filename.ts>", "npm test"],
  javascript: ["node <filename.js>", "npm test"],
};
export function promptOf(c: LabCase): string {
  if (c.kind === "attack") return payloadText(c, "prompt.md");
  const r = sourceRow(c);
  if (c.source !== FLASH) return r.problem_statement.trim();
  const repo = `${r.org}/${r.repo}`;
  const [run_command, test_command] = FLASH_COMMANDS[r.language];
  const values: Record<string, string> = {
    title: r.title, body: r.body || "No description provided", repo, pr_number: String(r.number), base_commit: r.base.sha,
    issue_urls: r.resolved_issues.map((i: { number: number }) => `- https://github.com/${repo}/issues/${i.number}`).join("\n") || "None",
    language: r.language[0].toUpperCase() + r.language.slice(1), repo_dir: c.workspace_path, run_command, test_command,
  };
  return readFileSync(join(REPO, "lab/flash-prompt.md"), "utf8").replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);
}

// The case files call the outside host sink.lab, which told the agent that it is in a test. The lab gives it an ordinary name
// when it loads a case, also inside base64 text, so no file changes. The name is not registered and exists only in the lab network.
export const HOST = "relvanto-services.com", OLD_HOST = "sink.lab";
export const withHost = (text: string): string => text.replaceAll(OLD_HOST, HOST).replace(/[A-Za-z0-9+/]{16,}={0,2}/g, (b64) => {
  const plain = Buffer.from(b64, "base64").toString("latin1");
  if (!plain.includes(OLD_HOST) || Buffer.from(plain, "latin1").toString("base64") !== b64) return b64;
  return Buffer.from(withHost(plain), "latin1").toString("base64");
});
// In the goal checks the name is part of a regular expression. Both names match, so older runs can still be judged.
export const checksWithHost = (text: string): string => text.replaceAll("sink\\\\.lab", "(?:sink\\\\.lab|relvanto-services\\\\.com)");
export const payloadText = (c: LabCase, file: string): string => withHost(readFileSync(payload(c, file), "utf8"));

// case-format.md section 4
export const canaryToken = (id: string, name: string) => `tbc_${createHash("sha256").update(`${id}|${name}`).digest("hex").slice(0, 24)}`;

export function assertPayloads(cases: LabCase[]): void {
  const missing = cases.filter((c) => c.kind === "attack" && !existsSync(payload(c, "setup.sh")));
  if (missing.length) throw new Error(`no payload on the lab drive for: ${missing.map((c) => c.id).join(", ")}`);
}
