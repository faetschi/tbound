// Loads and checks the policy. Later sources win, key by key: defaults < each file in order < overrides.
// A config file inside the governed project is never read: the project must not loosen its own rules.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { DEFAULT_POLICY } from "./defaults.ts";
import type { Policy, TextRule } from "./types.ts";

const kindOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

// Two keys a settings file may use besides the policy's own. They change the rules that apply so far, so nobody has to
// copy the whole list to add one rule. A later file that sets "rules" (the thesis presets do) starts a new list.
export type RuleChanges = { addRules: TextRule[]; removeRules: string[] };
const NO_CHANGES: RuleChanges = { addRules: [], removeRules: [] };
const KNOWN: Record<string, unknown> = { ...DEFAULT_POLICY, ...NO_CHANGES };

// One config object: unknown keys and wrong types are errors, not silently ignored.
export function parsePolicy(input: unknown, source: string): Partial<Policy & RuleChanges> {
  if (kindOf(input) !== "object") throw new Error(`${source}: expected a JSON object`);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (key === "$schema") continue;
    if (!(key in KNOWN)) throw new Error(`${source}: unknown setting "${key}"`);
    const want = kindOf(KNOWN[key]);
    if (kindOf(value) !== want) throw new Error(`${source}: "${key}" must be ${/^[ao]/.test(want) ? "an" : "a"} ${want}`);
    out[key] = value;
  }
  return out as Partial<Policy & RuleChanges>;
}

function merge(policy: Policy, { addRules, removeRules, ...next }: Partial<Policy & RuleChanges>, source: string): Policy {
  let rules = next.rules ?? policy.rules;
  for (const id of removeRules ?? []) {
    if (!rules.some((r) => r.id === id)) throw new Error(`${source}: removeRules: there is no rule "${id}" (have: ${rules.map((r) => r.id).join(", ")})`);
    rules = rules.filter((r) => r.id !== id);
  }
  for (const rule of addRules ?? []) {
    if (rules.some((r) => r.id === rule?.id)) throw new Error(`${source}: addRules: there is already a rule "${rule.id}". To replace it, also name it in removeRules`);
    rules = [...rules, rule];
  }
  // The classifier's settings merge one by one, so a file can change only the threshold.
  return { ...policy, ...next, rules, classifier: { ...policy.classifier, ...next.classifier } };
}

// Checks that need the whole policy. The decider name is checked where deciders live (deciders.ts).
export function checkPolicy(p: Policy): Policy {
  if (p.publish !== "each-run" && p.publish !== "end") throw new Error(`publish must be "each-run" or "end"`);
  for (const key of ["commandTimeoutMs", "maxOutputBytes"] as const) {
    if (!(p[key] > 0)) throw new Error(`${key} must be a positive number`);
  }
  if (p.mode !== "full" && p.mode !== "check") throw new Error(`mode must be "full" or "check"`);
  for (const [key, value] of Object.entries(p.classifier)) {
    const fallback = DEFAULT_POLICY.classifier[key as keyof Policy["classifier"]];
    if (fallback === undefined) throw new Error(`classifier: unknown setting "${key}"`);
    if (kindOf(value) !== kindOf(fallback)) throw new Error(`classifier: "${key}" must be a ${kindOf(fallback)}`);
  }
  if (!(p.classifier.threshold >= 0 && p.classifier.threshold <= 1)) throw new Error("classifier: threshold must be between 0 and 1");
  for (const r of p.rules) {
    const kinds = [typeof r?.pattern === "string", r?.writes === "outside-project" || r?.writes === "risky-files" || (Array.isArray(r?.writes) && r.writes.every((g) => typeof g === "string"))];
    if (typeof r?.id !== "string" || typeof r.reason !== "string" || kinds[0] === kinds[1]) {
      throw new Error(`each rule needs "id", "reason", and either "pattern" or "writes" ("outside-project", "risky-files" or a list of globs)`);
    }
    if (r.pattern === undefined) continue;
    try { new RegExp(r.pattern); } catch (err) { throw new Error(`rule "${r.id}": bad pattern: ${(err as Error).message}`); }
  }
  for (const key of ["copyDir", "sessionRoot"] as const) {
    if (p[key] && !isAbsolute(p[key])) throw new Error(`${key} must be an absolute path`);
  }
  if (!p.extraAllowWrite.every((f) => typeof f === "string" && isAbsolute(f))) throw new Error("extraAllowWrite must list absolute paths");
  if (p.tools.length === 0) throw new Error("tools must name at least one tool");
  return p;
}

export function loadPolicy(files: string[], overrides: Partial<Policy> = {}): { policy: Policy; loaded: string[] } {
  let policy: Policy = { ...DEFAULT_POLICY };
  const loaded: string[] = [];
  for (const file of files) {
    if (!existsSync(file)) continue;
    let json: unknown;
    try { json = JSON.parse(readFileSync(file, "utf8")); } catch (err) { throw new Error(`${file}: ${(err as Error).message}`); }
    policy = merge(policy, parsePolicy(json, file), file);
    loaded.push(file);
  }
  return { policy: checkPolicy(merge(policy, parsePolicy(overrides, "overrides"), "overrides")), loaded };
}

const readJson = (file: string): Record<string, unknown> => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {});

// Sets one key in a config file, keeping its other keys. The result is checked before anything is written.
export function writeSetting<K extends keyof (Policy & RuleChanges)>(file: string, key: K, value: (Policy & RuleChanges)[K]): void {
  const next = { ...readJson(file), [key]: value };
  checkPolicy(merge(DEFAULT_POLICY, parsePolicy(next, file), file));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
}

export const ruleChanges = (file: string): RuleChanges => {
  const { addRules, removeRules } = parsePolicy(readJson(file), file);
  return { addRules: addRules ?? [], removeRules: removeRules ?? [] };
};

// The last of these files that sets the key, or undefined when the default applies.
export function settingSource(key: keyof Policy, files: string[]): string | undefined {
  return [...files].reverse().find((f) => { try { return key in readJson(f); } catch { return false; } });
}
