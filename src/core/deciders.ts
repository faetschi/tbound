// Deciders, looked up by the name in policy.decider. A new decider is one more entry.
// They are fast feedback for the model, never a security boundary: the sandbox and the gate hold
// even when a decider is fooled.
import { homedir } from "node:os";
import { posix } from "node:path";
import { classifier } from "./classifier.ts";
import { riskyEntry } from "./gate.ts";
import { HOME_MARK, writeTargets } from "./writes.ts";
import type { Decider, DeciderContext, DeciderName, TextRule } from "./types.ts";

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

const within = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
const HARMLESS = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/;

function breaks(rule: TextRule, command: string, { cwd, tmpDir, policy }: DeciderContext): boolean {
  if (rule.pattern !== undefined) return regex(rule.pattern).test(command);
  const targets = writeTargets(command, { cwd, tmpDir });
  if (rule.writes === "outside-project") {
    return targets.some((t) => t.startsWith(HOME_MARK) || (!HARMLESS.test(t) && ![cwd, tmpDir, "/tmp"].some((f) => within(t, f))));
  }
  // The sandbox puts an empty folder over the user's home folder, so a file written there is lost without an error. "~" is not
  // that folder: for a command it is the scratch folder. Check mode has no sandbox.
  if (rule.writes === "hidden-home") {
    const home = homedir(), open = [cwd, tmpDir, "/tmp", ...policy.extraAllowWrite];
    return policy.mode === "full" && home !== "/" && targets.some((t) => within(t, home) && !open.some((f) => within(t, f)));
  }
  // By default the gate's own list, so rules and gate cannot disagree. "x/_" also catches a whole listed folder (rm -r .github).
  const globs = rule.writes === "risky-files" ? policy.riskyPaths : rule.writes;
  const listed = (path: string) => !!(riskyEntry(path, globs) ?? riskyEntry(`${path}/_`, globs));
  return targets.some((t) => {
    if (within(t, cwd)) return listed(posix.relative(cwd, t));
    // The gate's list is about the project. A rule's own globs also hold elsewhere, for example in another project.
    return rule.writes !== "risky-files" && ![tmpDir, "/tmp"].some((f) => within(t, f)) && listed(t.slice(1));
  });
}

// Reads policy.rules on every call, so the rules are pure configuration.
export const rulesDecider: Decider = {
  name: "rules",
  async decide(command, ctx) {
    const started = Date.now();
    const hit = ctx.policy.rules.find((r) => breaks(r, command, ctx));
    const usage = { latencyMs: Date.now() - started };
    return hit
      ? { allow: false, decider: "rules", ruleId: hit.id, reason: hit.reason, usage }
      : { allow: true, decider: "rules", reason: "no rule matched", usage };
  },
};

// Text rules first. The classifier is asked only about commands the rules allow.
export const composite: Decider = {
  name: "composite",
  async decide(command, ctx) {
    const byRules = await rulesDecider.decide(command, ctx);
    return byRules.allow ? classifier.decide(command, ctx) : byRules;
  },
};

export const DECIDERS: Record<DeciderName, Decider> = { "allow-all": allowAll, rules: rulesDecider, classifier, composite };

export function deciderFor(name: DeciderName): Decider {
  const d = DECIDERS[name];
  if (!d) throw new Error(`decider "${name}" is not available (have: ${Object.keys(DECIDERS).join(", ")})`);
  return d;
}
