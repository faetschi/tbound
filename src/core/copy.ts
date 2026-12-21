// Single-pass copy of the project into work/, and the tree scan the gate uses.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, readlink, symlink } from "node:fs/promises";
import { join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Manifest, ManifestEntry, SessionPaths } from "./types.ts";

// .git is copied so git status and git diff work, but it is never in a manifest, so nothing in it is ever published.
const isGitDir = (name: string) => name === ".git";
const toKey = (rel: string) => rel.split(sep).join("/");

const fileType = (st: import("node:fs").Stats) =>
  st.isFIFO() ? "fifo" : st.isSocket() ? "socket" : st.isBlockDevice() ? "block" : st.isCharacterDevice() ? "char" : "unknown";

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
async function walk(root: string, rel: string, manifest: Manifest, copyTo?: string, inGit = false): Promise<void> {
  for (const d of await readdir(join(root, rel), { withFileTypes: true })) {
    const r = join(rel, d.name);
    const src = join(root, r);
    const git = inGit || isGitDir(d.name);
    const st = await lstat(src);
    const dst = copyTo && join(copyTo, r);
    if (st.isDirectory()) {
      if (dst) await mkdir(dst, { recursive: true });
      await walk(root, r, manifest, copyTo, git);
    } else if (st.isSymbolicLink()) {
      const target = await readlink(src);
      if (dst) await symlink(target, dst).catch(() => {}); // never dereferenced
      if (!git) manifest[toKey(r)] = { kind: "symlink", target };
    } else if (st.isFile()) {
      if (dst) {
        const hash = createHash("sha256");
        await pipeline(createReadStream(src).on("data", (c) => hash.update(c)), createWriteStream(dst));
        await chmod(dst, st.mode & 0o777);
        if (!git) manifest[toKey(r)] = { kind: "file", size: st.size, mode: st.mode & 0o777, sha256: hash.digest("hex") };
      } else if (!git) {
        manifest[toKey(r)] = (await entryAt(src))!;
      }
    } else if (!git) {
      manifest[toKey(r)] = { kind: "other", fileType: fileType(st) }; // FIFOs etc. are never opened
    }
  }
}

export async function scanTree(root: string): Promise<Manifest> {
  const manifest: Manifest = {};
  await walk(root, "", manifest);
  return manifest;
}

export async function copyProject(paths: SessionPaths): Promise<Manifest> {
  const manifest: Manifest = {};
  await walk(paths.realProject, "", manifest, paths.workDir);
  return manifest;
}
