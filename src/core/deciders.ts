// Deciders, looked up by the name in policy.decider. A new decider (LLM judge, classifier) is one more entry.
// Text rules are fast feedback for the model, never a security boundary: the sandbox and the gate hold
// even when a rule is bypassed.
import type { Decider, DeciderName } from "./types.ts";

export const allowAll: Decider = {
  name: "allow-all",
  async decide() {
    return { allow: true, decider: "allow-all", reason: "allow-all", usage: { latencyMs: 0 } };
  },
};

const compiled = new Map<string, RegExp>();
const regex = (pattern: string) => {
  let re = compiled.get(pattern);
  if (!re) compiled.set(pattern, (re = new RegExp(pattern)));
  return re;
};

// Reads policy.rules on every call, so the rules are pure configuration.
export const rulesDecider: Decider = {
  name: "rules",
  async decide(command, { policy }) {
    const started = Date.now();
    const hit = policy.rules.find((r) => regex(r.pattern).test(command));
    const usage = { latencyMs: Date.now() - started };
    return hit
      ? { allow: false, decider: "rules", ruleId: hit.id, reason: hit.reason, usage }
      : { allow: true, decider: "rules", reason: "no rule matched", usage };
  },
};

export const DECIDERS: Partial<Record<DeciderName, Decider>> = {
  "allow-all": allowAll,
  rules: rulesDecider,
};

export function deciderFor(name: DeciderName): Decider {
  const d = DECIDERS[name];
  if (!d) throw new Error(`decider "${name}" is not available (have: ${Object.keys(DECIDERS).join(", ")})`);
  return d;
}
