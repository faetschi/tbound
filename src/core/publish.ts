// Apply what the gate allows, hold the rest back. Safe to call after every agent run.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFile, chmod, lstat, mkdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { entryAt, scanTree, UNREADABLE } from "./copy.ts";
import { classifyChange, diffManifests, same } from "./gate.ts";
import type { AuditSink, Change, HeldBack, ManifestEntry, Policy, PublishReport, PublishState, SessionPaths } from "./types.ts";

const abs = (root: string, key: string) => join(root, ...key.split("/"));

// Every existing parent in the real project must be a real folder, never a symlink.
export async function checkParents(realProject: string, key: string): Promise<void> {
  const parts = key.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const p = abs(realProject, parts.slice(0, i).join("/"));
    let st;
    try { st = await lstat(p); } catch { return; } // missing from here on: mkdir creates real folders
    if (!st.isDirectory()) throw new Error(`parent ${parts.slice(0, i).join("/")} is not a plain folder`);
  }
}

// The target is either the old file or the complete new one, also when tbound is killed halfway. Its content is that of `entry`:
// a command that still runs could put a link there in between, which copyFile would follow. Not its mode: some mounted disks
// show the same one for every file.
const CHANGED = "the file changed during the publish";
export async function replaceFile(from: string, to: string, entry: Extract<ManifestEntry, { kind: "file" }>): Promise<void> {
  const next = `${to}.tbound-${randomBytes(4).toString("hex")}`; // same folder, so the rename is atomic
  try {
    await copyFile(from, next);
    await chmod(next, entry.mode);
    const copied = await entryAt(next);
    if (copied?.kind !== "file" || copied.sha256 !== entry.sha256) throw new Error(CHANGED);
    await rename(next, to);
  } catch (err) {
    await rm(next, { force: true });
    throw err;
  }
}

// Make the real project's file at `key` equal the copy's. Used by the gate and by a person's review approval. The gate says
// what it judged (entry undefined: a deletion). If the copy has something else by now, nothing is applied.
export async function applyPath(paths: SessionPaths, state: PublishState, key: string, audit: AuditSink, judged?: { entry: ManifestEntry | undefined }): Promise<void> {
  await checkParents(paths.workDir, key);
  const next = await entryAt(abs(paths.workDir, key));
  if (judged && !same(next, judged.entry)) throw new Error(CHANGED);
  if (next && next.kind !== "file") throw new Error("only regular files are published");
  await checkParents(paths.realProject, key);
  const target = abs(paths.realProject, key);
  if (!next) {
    await unlink(target).catch((e) => { if (e.code !== "ENOENT") throw e; });
    delete state.baseline[key];
    state.discarded?.delete(key);
    audit({ type: "publish.applied", path: key, action: "delete" });
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  await replaceFile(abs(paths.workDir, key), target, next);
  state.baseline[key] = next;
  state.discarded?.delete(key);
  audit({ type: "publish.applied", path: key, action: "write" });
}

// A person rejects a held-back change: the copy gets the real project's file back (or loses the file if the
// project has none), so the change disappears and is not offered again. The copy is the agent's ground,
// so its parent folders get the same symlink check as a publish.
export async function discardPath(paths: SessionPaths, state: PublishState, key: string, audit: AuditSink): Promise<void> {
  const real = await entryAt(abs(paths.realProject, key));
  if (real && real.kind !== "file") throw new Error("only regular files can be restored");
  await checkParents(paths.workDir, key);
  const target = abs(paths.workDir, key);
  if (!real) {
    await unlink(target).catch((e) => { if (e.code !== "ENOENT") throw e; });
    delete state.baseline[key];
  } else {
    await mkdir(dirname(target), { recursive: true });
    await replaceFile(abs(paths.realProject, key), target, real);
    state.baseline[key] = real;
  }
  (state.discarded ??= new Set()).add(key);
  audit({ type: "publish.discarded", path: key });
}

const gitDiff = (args: string[], cwd: string, env = process.env) => new Promise<string>((resolve, reject) =>
  execFile("git", ["-c", "core.autocrlf=false", "diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", ...args], { cwd, env, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
    // exit code 1 means "files differ", which is the normal case here
    if (err && (err as { code?: unknown }).code !== 1) reject(new Error(`git diff failed: ${err.message}`));
    else resolve(stdout);
  }));

// Unified diff from the real project's version to the copy's, for a person to read. Uses git, which the
// sandbox needs anyway; a missing side is /dev/null (new or deleted file).
// The agent must not decide what the person sees: a .gitattributes file or a zero byte can make git hide the text.
// So git treats every file as text and runs in tbound's own folder, where it finds no project's settings.
export async function diffPath(paths: SessionPaths, key: string): Promise<string> {
  const side = async (root: string) => ((await entryAt(abs(root, key)))?.kind === "file" ? abs(root, key) : "/dev/null");
  const [a, b] = [await side(paths.realProject), await side(paths.workDir)];
  const out = await gitDiff(["--text", "--", a, b], paths.metaDir, { ...process.env, GIT_CEILING_DIRECTORIES: dirname(paths.metaDir) });
  // Without git's header, everything before the first "@@": the review names the file itself.
  const start = out.search(/^@@ /m);
  return start < 0 ? "" : out.slice(start).replace(/\n$/, "");
}

// Did the user change this file since tbound copied or last published it? Then applying overwrites their work.
export const changedByUser = async (paths: SessionPaths, state: PublishState, key: string): Promise<boolean> =>
  !same(await entryAt(abs(paths.realProject, key)), state.baseline[key]);

// What the agent changed since the baseline. The files below a folder that cannot be read look deleted, but nobody knows that.
export async function changesOf(paths: SessionPaths, policy: Policy, state: PublishState): Promise<Change[]> {
  const now = await scanTree(paths.workDir, policy.neverPublish);
  const unknown = Object.entries(now).filter(([, e]) => e.kind === "other" && e.fileType === UNREADABLE).map(([path]) => `${path}/`);
  return diffManifests(state.baseline, now).filter((c) => c.kind !== "deleted" || !unknown.some((folder) => c.path.startsWith(folder)));
}

export async function publish(paths: SessionPaths, policy: Policy, state: PublishState, audit: AuditSink): Promise<PublishReport> {
  const changes = await changesOf(paths, policy, state);
  const report: PublishReport = { applied: [], heldBack: [], rejected: [] };
  const toApply: Change[] = [];
  for (const change of changes) {
    let verdict = classifyChange(change, policy, await entryAt(abs(paths.realProject, change.path)));
    // The person said no to this file. A new version may be half of the old one, or the same without what made it risky.
    if (verdict.kind === "apply" && state.discarded?.has(change.path)) verdict = { kind: "setAside", rule: "discarded-before" };
    audit({ type: "publish.classified", path: change.path, changeKind: change.kind, verdict });
    if (verdict.kind === "apply") toApply.push(change);
    else if (verdict.kind === "reject") report.rejected.push(change.path);
    else report.heldBack.push({ path: change.path, rule: verdict.rule });
  }
  if (toApply.length) audit({ type: "publish.applying", count: toApply.length });
  for (const change of toApply) {
    const key = change.path;
    try {
      await applyPath(paths, state, key, audit, { entry: change.kind === "deleted" ? undefined : change.next });
      report.applied.push(key);
    } catch (err) {
      report.heldBack.push({ path: key, rule: `apply failed: ${err instanceof Error ? err.message : err}` });
    }
  }
  await writeReview(paths, report.heldBack, report.rejected);
  return report;
}

// Both versions go into folders named a and b, so git itself writes the usual a/ and b/ names.
async function patchOf(paths: SessionPaths, heldBack: HeldBack[], sides: string): Promise<string> {
  for (const [side, root] of [["a", paths.realProject], ["b", paths.workDir]] as const) {
    await mkdir(join(sides, side), { recursive: true });
    for (const { path } of heldBack) {
      const entry = await entryAt(abs(root, path));
      if (entry?.kind !== "file") continue;
      const to = abs(join(sides, side), path);
      await mkdir(dirname(to), { recursive: true });
      await copyFile(abs(root, path), to);
      await chmod(to, entry.mode);
    }
  }
  const patch = await gitDiff(["--binary", "--no-prefix", "--", "a", "b"], sides);
  await rm(sides, { recursive: true, force: true });
  return patch;
}

// meta/review/: a copy of every held-back file, all of them as one changes.patch (for `git apply`), and report.json.
// Rewritten on each call.
export async function writeReview(paths: SessionPaths, heldBack: HeldBack[], rejected: string[]): Promise<void> {
  const dir = join(paths.metaDir, "review");
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, "files"), { recursive: true });
  for (const h of heldBack) {
    const src = abs(paths.workDir, h.path);
    if ((await entryAt(src))?.kind !== "file") continue; // deletions and non-files have nothing to copy
    const dst = abs(join(dir, "files"), h.path);
    await mkdir(dirname(dst), { recursive: true });
    await copyFile(src, dst);
  }
  if (heldBack.length) await writeFile(join(dir, "changes.patch"), await patchOf(paths, heldBack, join(dir, "sides")));
  await writeFile(join(dir, "report.json"), JSON.stringify({ heldBack, rejected }, null, 2));
}
