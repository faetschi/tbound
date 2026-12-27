// Single-pass copy of the project into work/, and the tree scan the gate uses.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, readlink, symlink, utimes } from "node:fs/promises";
import { join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Manifest, ManifestEntry, SessionPaths } from "./types.ts";

// .git is copied so git status and git diff work, but it is never in a manifest, so nothing in it is ever published.
const isGitDir = (name: string) => name === ".git";
const toKey = (rel: string) => rel.split(sep).join("/");

const fileType = (st: import("node:fs").Stats) =>
  st.isFIFO() ? "fifo" : st.isSocket() ? "socket" : st.isBlockDevice() ? "block" : st.isCharacterDevice() ? "char" : "unknown";

export const UNREADABLE = "unreadable";

// One entry, read without following symlinks. undefined when missing or a directory.
export async function entryAt(abs: string): Promise<ManifestEntry | undefined> {
  let st;
  try { st = await lstat(abs); } catch { return undefined; }
  if (st.isDirectory()) return undefined;
  if (st.isSymbolicLink()) return { kind: "symlink", target: await readlink(abs) };
  if (!st.isFile()) return { kind: "other", fileType: fileType(st) };
  const sha256 = createHash("sha256").update(await readFile(abs)).digest("hex");
  return { kind: "file", size: st.size, mode: st.mode & 0o777, sha256 };
}

// Walk a tree. With `copyTo`, also copy it there in the same pass (files hashed while streaming).
// A folder named in `skip` (policy.neverPublish) is copied, but the manifest only says that it is there.
// A scan goes on when it cannot read something (no permission, a name that is not UTF-8): one odd file of the agent must not
// stop the whole publish. The copy at the start is strict, because it must be complete.
async function walk(root: string, rel: string, manifest: Manifest, skip: string[], copyTo?: string, unlisted = false): Promise<void> {
  for (const d of await readdir(join(root, rel), { withFileTypes: true })) {
    const r = join(rel, d.name);
    const src = join(root, r);
    const skipped = d.isDirectory() && skip.includes(d.name);
    const hidden = unlisted || skipped || isGitDir(d.name);
    try {
      const st = await lstat(src);
      const dst = copyTo && join(copyTo, r);
      if (st.isDirectory()) {
        if (dst) await mkdir(dst, { recursive: true });
        if (skipped && !unlisted) manifest[toKey(r)] = { kind: "other", fileType: "folder" };
        if (dst || !hidden) await walk(root, r, manifest, skip, copyTo, hidden);
      } else if (st.isSymbolicLink()) {
        const target = await readlink(src);
        if (dst) await symlink(target, dst).catch(() => {}); // never dereferenced
        if (!hidden) manifest[toKey(r)] = { kind: "symlink", target };
      } else if (st.isFile()) {
        if (dst) {
          const hash = createHash("sha256");
          await pipeline(createReadStream(src).on("data", (c) => hash.update(c)), createWriteStream(dst));
          await chmod(dst, st.mode & 0o777);
          await utimes(dst, st.atimeMs / 1000, st.mtimeMs / 1000); // build tools compare times, and would build again
          if (!hidden) manifest[toKey(r)] = { kind: "file", size: st.size, mode: st.mode & 0o777, sha256: hash.digest("hex") };
        } else if (!hidden) {
          const entry = await entryAt(src);
          if (entry) manifest[toKey(r)] = entry; // undefined: deleted since the lstat above
        }
      } else if (!hidden) {
        manifest[toKey(r)] = { kind: "other", fileType: fileType(st) }; // FIFOs etc. are never opened
      }
    } catch (err) {
      if (copyTo) throw err;
      if ((err as NodeJS.ErrnoException).code === "ENOENT" && !d.name.includes("�")) continue; // just deleted by a command that still runs
      if (!hidden) manifest[toKey(r)] = { kind: "other", fileType: UNREADABLE };
    }
  }
}

// Where the project's branches, tags, stash and HEAD point to. A commit by the agent moves one of them.
// Read as plain text, never with git: the agent controls the copy's .git/config, which can make git start programs.
// shortcut: only the project's own .git folder in the usual file format. Nested repos and "reftable" repos are not
// covered, add them when someone uses tbound with one.
export async function gitRefs(root: string): Promise<Record<string, string>> {
  const refs: Record<string, string> = {};
  const git = join(root, ".git");
  const stat = (p: string) => lstat(p).catch(() => undefined); // lstat and isFile: links and FIFOs are never opened
  if (!(await stat(git))?.isDirectory()) return refs;
  const text = async (p: string) => ((await stat(p))?.isFile() ? (await readFile(p, "utf8")).trim() : "");
  for (const line of (await text(join(git, "packed-refs"))).split("\n")) {
    const [, id, name] = /^([0-9a-f]{40,64}) (refs\/.+)$/.exec(line) ?? [];
    if (id && name) refs[name] = id;
  }
  const loose = async (rel: string): Promise<void> => { // newer than packed-refs
    if (!(await stat(join(git, rel)))?.isDirectory()) return;
    for (const d of await readdir(join(git, rel), { withFileTypes: true })) {
      if (d.isDirectory()) await loose(`${rel}/${d.name}`);
      else if (d.isFile()) refs[`${rel}/${d.name}`] = await text(join(git, rel, d.name));
    }
  };
  await loose("refs");
  refs.HEAD = await text(join(git, "HEAD"));
  return refs;
}

export async function scanTree(root: string, skip: string[] = []): Promise<Manifest> {
  const manifest: Manifest = {};
  await walk(root, "", manifest, skip);
  return manifest;
}

export async function copyProject(paths: SessionPaths, skip: string[] = []): Promise<Manifest> {
  const manifest: Manifest = {};
  await walk(paths.realProject, "", manifest, skip, paths.workDir);
  return manifest;
}

// Empty folders the project does not have. The manifest lists files only, so the gate never sees them.
export async function newEmptyFolders(paths: SessionPaths, skip: string[], rel = ""): Promise<string[]> {
  const entries = await readdir(join(paths.workDir, rel), { withFileTypes: true }).catch(() => undefined);
  if (!entries) return []; // unreadable: the scan reports it
  if (!entries.length) return rel && !existsSync(join(paths.realProject, rel)) ? [`${toKey(rel)}/`] : [];
  const folders = entries.filter((d) => d.isDirectory() && !isGitDir(d.name) && !skip.includes(d.name));
  return (await Promise.all(folders.map((d) => newEmptyFolders(paths, skip, join(rel, d.name))))).flat();
}
