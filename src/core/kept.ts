// Changes that still wait when Pi quits: held back, or from a run the user stopped. The copy goes, so they are saved in a
// folder that survives a restart of the machine, and go into the next copy of the same chat. The adapter names both.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { entryAt } from "./copy.ts";
import { same } from "./gate.ts";
import { checkParents } from "./publish.ts";
import type { Change, HeldBack, KeepFor, ManifestEntry, PublishState, SessionPaths } from "./types.ts";

// base: the project's file that the change was made from (null: none). rule: why it was held back (none: the gate has not seen it).
type KeptChange = { path: string; base: ManifestEntry | null; deleted: boolean; rule?: string };
// discarded: see PublishState.
export type Kept = { dir: string; realProject: string; chat: string; changes: KeptChange[]; discarded: string[] };

const abs = (root: string, key: string) => join(root, ...key.split("/"));
const isFile = (e: ManifestEntry | undefined) => !e || e.kind === "file";

const writeList = ({ dir, ...list }: Kept) => writeFile(join(dir, "kept.json"), JSON.stringify(list, null, 2));

// undefined: nothing waits. Links and special files are left out, because they are never published.
export async function saveKept(paths: SessionPaths, state: PublishState, all: Change[], heldBack: HeldBack[], keep: KeepFor): Promise<Kept | undefined> {
  const changes = all.map((c) => ({ path: c.path, prev: c.kind === "added" ? undefined : c.prev, next: c.kind === "deleted" ? undefined : c.next }))
    .filter((c) => isFile(c.prev) && isFile(c.next));
  if (!changes.length) return undefined;
  const dir = join(keep.folder, paths.sessionId);
  await mkdir(dir, { recursive: true, mode: 0o700 }); // holds files of the project
  for (const { path, next } of changes) {
    if (next?.kind !== "file") continue;
    const to = abs(join(dir, "files"), path);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(abs(paths.workDir, path), to);
    await chmod(to, next.mode);
  }
  const kept: Kept = {
    dir, realProject: paths.realProject, chat: keep.chat, discarded: [...(state.discarded ?? [])],
    changes: changes.map(({ path, prev, next }) => ({ path, base: prev ?? null, deleted: !next, rule: heldBack.find((h) => h.path === path)?.rule })),
  };
  await writeList(kept); // last: without it the folder does not count
  return kept;
}

// What waits for this project, oldest first. A folder that cannot be read is left alone.
export function listKept(folder: string, realProject: string): Kept[] {
  return (existsSync(folder) ? readdirSync(folder).sort() : []).flatMap((id) => {
    const dir = join(folder, id);
    try {
      const kept = { ...(JSON.parse(readFileSync(join(dir, "kept.json"), "utf8")) as Omit<Kept, "dir">), dir };
      return kept.realProject === realProject ? [kept] : [];
    } catch { return []; }
  });
}

// Puts the changes into the copy again. The baseline becomes the file they were made from, so the gate sees them as the
// agent's changes, and a file that the user changed meanwhile as changed on both sides.
// What does not fit any more stays in the folder, and is not tried again: a person has to look at it.
export async function restoreKept(paths: SessionPaths, state: PublishState, kept: Kept): Promise<{ restored: KeptChange[]; left: string[] }> {
  const restored: KeptChange[] = [], left: KeptChange[] = [];
  state.discarded = new Set([...(state.discarded ?? []), ...kept.discarded]);
  for (const change of kept.changes) {
    const { path, base, deleted } = change, from = abs(join(kept.dir, "files"), path), to = abs(paths.workDir, path);
    try {
      const now = await entryAt(to), theirs = await entryAt(from);
      if (!deleted && theirs?.kind !== "file") throw new Error("the saved file is gone");
      if (same(now, deleted ? undefined : theirs)) continue; // the user made the same change
      if (!same(now, state.baseline[path])) throw new Error("the agent already changed this file in this copy");
      await checkParents(paths.workDir, path);
      if (deleted) await unlink(to);
      else {
        await mkdir(dirname(to), { recursive: true });
        await copyFile(from, to);
        await chmod(to, theirs!.kind === "file" ? theirs!.mode : 0o600);
      }
      const rule = change.rule && !same(state.baseline[path], base ?? undefined) ? "changed-on-both-sides" : change.rule;
      if (base) state.baseline[path] = base;
      else delete state.baseline[path];
      restored.push({ ...change, rule });
    } catch {
      left.push(change);
    }
  }
  if (left.length) await writeList({ ...kept, chat: "", changes: left });
  else await rm(kept.dir, { recursive: true, force: true });
  return { restored, left: left.map((c) => c.path) };
}
