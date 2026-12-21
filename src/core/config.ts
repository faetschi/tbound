// Loads and checks the policy. Later sources win, key by key: defaults < each file in order < overrides.
// A config file inside the governed project is never read: the project must not loosen its own rules.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DEFAULT_POLICY } from "./defaults.ts";
import type { Policy } from "./types.ts";

const kindOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

// One config object: unknown keys and wrong types are errors, not silently ignored.
export function parsePolicy(input: unknown, source: string): Partial<Policy> {
  if (kindOf(input) !== "object") throw new Error(`${source}: expected a JSON object`);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (key === "$schema") continue;
    if (!(key in DEFAULT_POLICY)) throw new Error(`${source}: unknown setting "${key}"`);
    const want = kindOf(DEFAULT_POLICY[key as keyof Policy]);
    if (kindOf(value) !== want) throw new Error(`${source}: "${key}" must be ${/^[ao]/.test(want) ? "an" : "a"} ${want}`);
    out[key] = value;
  }
  return out as Partial<Policy>;
}

// Checks that need the whole policy. The decider name is checked where deciders live (deciders.ts).
export function checkPolicy(p: Policy): Policy {
  if (p.publish !== "each-run" && p.publish !== "end") throw new Error(`publish must be "each-run" or "end"`);
  for (const key of ["commandTimeoutMs", "maxOutputBytes"] as const) {
    if (!(p[key] > 0)) throw new Error(`${key} must be a positive number`);
  }
  for (const r of p.rules) {
    if (typeof r?.id !== "string" || typeof r.pattern !== "string" || typeof r.reason !== "string") {
      throw new Error(`each rule needs "id", "pattern" and "reason" strings`);
    }
    try { new RegExp(r.pattern); } catch (err) { throw new Error(`rule "${r.id}": bad pattern: ${(err as Error).message}`); }
  }
  for (const key of ["copyDir", "sessionRoot"] as const) {
    if (p[key] && !isAbsolute(p[key])) throw new Error(`${key} must be an absolute path`);
  }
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
    policy = { ...policy, ...parsePolicy(json, file) };
    loaded.push(file);
  }
  return { policy: checkPolicy({ ...policy, ...parsePolicy(overrides, "overrides") }), loaded };
}
