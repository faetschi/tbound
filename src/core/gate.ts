// The publish gate's decisions. Pure: no file access, so every rule is unit-testable.
import type { Change, Manifest, ManifestEntry, Policy, Verdict } from "./types.ts";

// Minimal glob: "**/" = any folders (or none), "**" = anything, "*" = anything but "/", "?" = one char but "/".
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (glob.startsWith("**/", i)) { re += "(?:.*/)?"; i += 2; }
    else if (glob.startsWith("**", i)) { re += ".*"; i += 1; }
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export const matchesAny = (path: string, globs: string[]) => globs.some((g) => globToRegExp(g).test(path));

// The first entry of a list of risky files that matches. Upper and lower case count as the same: tools accept AGENTS.MD and
// makefile too, and some disks do not tell the names apart.
export const riskyRegExp = (glob: string) => new RegExp(globToRegExp(glob), "i");
export const riskyEntry = (path: string, globs: string[]) => globs.find((g) => riskyRegExp(g).test(path));

export const same = (a: ManifestEntry | undefined, b: ManifestEntry | undefined): boolean => {
  if (!a || !b) return a === b;
  if (a.kind === "file" && b.kind === "file") return a.sha256 === b.sha256 && a.mode === b.mode;
  if (a.kind === "symlink" && b.kind === "symlink") return a.target === b.target;
  return a.kind === b.kind;
};

export function diffManifests(baseline: Manifest, end: Manifest): Change[] {
  const changes: Change[] = [];
  for (const path of new Set([...Object.keys(baseline), ...Object.keys(end)])) {
    const prev = baseline[path], next = end[path];
    if (same(prev, next)) continue;
    if (!next) changes.push({ kind: "deleted", path, prev: prev! });
    else if (!prev) changes.push({ kind: "added", path, next });
    else if (prev.kind === "file" && next.kind === "file") changes.push({ kind: "modified", path, prev, next });
    else changes.push({ kind: "typeChanged", path, prev, next });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

const prevOf = (c: Change) => (c.kind === "added" ? undefined : c.prev);
const nextOf = (c: Change) => (c.kind === "deleted" ? undefined : c.next);
const isExec = (e: ManifestEntry | undefined) => e?.kind === "file" && (e.mode & 0o111) !== 0;

// First match wins. `real` is the entry in the real project right now.
export function classifyChange(change: Change, policy: Policy, real: ManifestEntry | undefined): Verdict {
  const prev = prevOf(change), next = nextOf(change);
  if (change.path.split("/").includes(".git")) return { kind: "reject", rule: "git" };
  if ((prev && prev.kind !== "file") || (next && next.kind !== "file")) return { kind: "reject", rule: "not-regular" };
  if (!same(real, prev)) return { kind: "setAside", rule: "changed-on-both-sides" };
  const risky = riskyEntry(change.path, policy.riskyPaths);
  if (risky) return { kind: "setAside", rule: `risky: ${risky}` };
  if (policy.setAsideNewExecutable && isExec(next) && !isExec(prev)) return { kind: "setAside", rule: "risky: new executable" };
  if (change.kind === "deleted" && matchesAny(change.path, policy.setAsideDeletions)) return { kind: "setAside", rule: "risky: deletion" };
  if (matchesAny(change.path, policy.allowedPaths)) return { kind: "apply", rule: "allowed-path" };
  return { kind: "setAside", rule: "outside-scope" };
}
