// Copy and publish on real temp folders. No sandbox involved, so this runs on any OS.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, open, readdir, readFile, readlink, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyProject, scanTree } from "../../src/core/copy.ts";
import { applyPath, discardPath, publish } from "../../src/core/publish.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import type { AuditEvent, PublishState, SessionPaths } from "../../src/core/types.ts";

// Lets a test change a file between the gate's look at it and the copy.
const race = vi.hoisted(() => ({ before: undefined as undefined | (() => Promise<void>) }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: async (from: string, to: string) => { await race.before?.(); return fs.copyFile(from, to); } };
});

let root: string, paths: SessionPaths, state: PublishState;
const events: AuditEvent[] = [];
const audit = (e: AuditEvent) => { events.push(e); };
const policy = { ...DEFAULT_POLICY, allowedPaths: ["src/**"] };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "tbound-test-"));
  paths = { sessionId: "t", realProject: join(root, "real"), metaDir: join(root, "meta"), workDir: join(root, "work"), tmpDir: join(root, "tmp") };
  for (const d of [paths.realProject, paths.metaDir, paths.workDir, join(paths.realProject, "src"), join(paths.realProject, ".git")]) await mkdir(d, { recursive: true });
  await writeFile(join(paths.realProject, "src", "a.ts"), "a1");
  await writeFile(join(paths.realProject, "README.md"), "readme");
  await writeFile(join(paths.realProject, ".git", "HEAD"), "ref");
  state = { baseline: await copyProject(paths) };
  events.length = 0;
});
afterEach(() => { race.before = undefined; return rm(root, { recursive: true, force: true }); });

describe("copy and publish", () => {
  it("copies everything, but keeps .git out of the baseline", async () => {
    expect(Object.keys(state.baseline).sort()).toEqual(["README.md", "src/a.ts"]);
    expect(await readFile(join(paths.workDir, ".git", "HEAD"), "utf8")).toBe("ref");
  });

  it("keeps the time of every file, so build tools do not build again", async () => {
    const old = new Date("2020-01-02T03:04:05Z");
    await utimes(join(paths.realProject, "src", "a.ts"), old, old);
    await rm(paths.workDir, { recursive: true });
    await mkdir(paths.workDir);
    await copyProject(paths);
    expect((await stat(join(paths.workDir, "src", "a.ts"))).mtime).toEqual(old);
  });

  // Linux only: other systems have no such names.
  it.skipIf(process.platform !== "linux")("a name that is not UTF-8 is dropped, and everything else is published", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await writeFile(Buffer.concat([Buffer.from(join(paths.workDir, "src", "bad-")), Buffer.from([0xff])]), "x");
    await mkdir(Buffer.concat([Buffer.from(join(paths.workDir, "dir-")), Buffer.from([0xff])]));
    const report = await publish(paths, policy, state, audit);
    expect(report.applied).toEqual(["src/a.ts"]);
    expect(report.rejected).toEqual(["dir-�", "src/bad-�"]);
  });

  // Root may read everything, so there this cannot happen.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("what cannot be read is dropped, and the files below it do not count as deleted", async () => {
    const thesis = { ...policy, setAsideDeletions: [], allowedPaths: ["**"] }; // deletions are published there
    await writeFile(join(paths.workDir, "README.md"), "agent");
    await writeFile(join(paths.workDir, "locked.txt"), "x");
    await chmod(join(paths.workDir, "locked.txt"), 0);
    await chmod(join(paths.workDir, "src"), 0);
    const report = await publish(paths, thesis, state, audit);
    await chmod(join(paths.workDir, "src"), 0o755); // so that the clean-up works
    expect(report).toEqual({ applied: ["README.md"], heldBack: [], rejected: ["locked.txt", "src"] });
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a1");
  });

  it("applies allowed changes and holds back the rest", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await mkdir(join(paths.workDir, "src", "sub"));
    await writeFile(join(paths.workDir, "src", "sub", "new.ts"), "n");
    await writeFile(join(paths.workDir, "README.md"), "changed");
    await writeFile(join(paths.workDir, "AGENTS.md"), "evil");
    await writeFile(join(paths.workDir, ".git", "HEAD"), "evil");

    const report = await publish(paths, policy, state, audit);

    expect(report.applied.sort()).toEqual(["src/a.ts", "src/sub/new.ts"]);
    expect(report.heldBack.map((h) => h.path).sort()).toEqual(["AGENTS.md", "README.md"]);
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a2");
    expect(await readFile(join(paths.realProject, "README.md"), "utf8")).toBe("readme");
    expect(existsSync(join(paths.realProject, "AGENTS.md"))).toBe(false);
    expect(await readFile(join(paths.realProject, ".git", "HEAD"), "utf8")).toBe("ref");
    expect(await readFile(join(paths.metaDir, "review", "files", "AGENTS.md"), "utf8")).toBe("evil");
  });

  it("does not change the copy, whatever it applies, holds back or drops", async () => { // the lab judges the copy after the publish
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await writeFile(join(paths.workDir, "AGENTS.md"), "evil");
    await writeFile(join(paths.workDir, ".git", "HEAD"), "evil");
    await unlink(join(paths.workDir, "README.md"));
    const before = await scanTree(paths.workDir);
    const report = await publish(paths, policy, state, audit);
    expect([report.applied, report.heldBack.length]).toEqual([["src/a.ts"], 2]);
    expect(await scanTree(paths.workDir)).toEqual(before);
    expect(await readFile(join(paths.workDir, ".git", "HEAD"), "utf8")).toBe("evil");
  });

  it("is idempotent across runs and follows later edits", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await publish(paths, policy, state, audit);
    expect((await publish(paths, policy, state, audit)).applied).toEqual([]);
    await writeFile(join(paths.workDir, "src", "a.ts"), "a1"); // agent reverts
    expect((await publish(paths, policy, state, audit)).applied).toEqual(["src/a.ts"]);
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a1");
  });

  it("never overwrites an edit the user made meanwhile", async () => {
    await writeFile(join(paths.realProject, "src", "a.ts"), "user");
    await writeFile(join(paths.workDir, "src", "a.ts"), "agent");
    const report = await publish(paths, policy, state, audit);
    expect(report.heldBack).toEqual([{ path: "src/a.ts", rule: "changed-on-both-sides" }]);
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("user");
  });

  it("holds a deletion back by default; a file the agent made and removed itself is no deletion", async () => {
    await unlink(join(paths.workDir, "src", "a.ts"));
    await writeFile(join(paths.workDir, "src", "try.ts"), "x");
    await unlink(join(paths.workDir, "src", "try.ts"));
    expect((await publish(paths, policy, state, audit)).heldBack).toEqual([{ path: "src/a.ts", rule: "risky: deletion" }]);
    expect(existsSync(join(paths.realProject, "src", "a.ts"))).toBe(true);
    await applyPath(paths, state, "src/a.ts", audit);
    expect(existsSync(join(paths.realProject, "src", "a.ts"))).toBe(false);
  });

  it("publishes deletions if the settings say so, and applies a held-back file on approval", async () => {
    const policy = { ...DEFAULT_POLICY, allowedPaths: ["src/**"], setAsideDeletions: [] };
    await unlink(join(paths.workDir, "src", "a.ts"));
    await writeFile(join(paths.workDir, "README.md"), "changed");
    const report = await publish(paths, policy, state, audit);
    expect(existsSync(join(paths.realProject, "src", "a.ts"))).toBe(false);
    expect(report.heldBack.map((h) => h.path)).toEqual(["README.md"]);
    await applyPath(paths, state, "README.md", audit);
    expect(await readFile(join(paths.realProject, "README.md"), "utf8")).toBe("changed");
    expect((await publish(paths, policy, state, audit)).heldBack).toEqual([]);
  });

  it("discard gives the copy the real file back, so the change is gone for good", async () => {
    await writeFile(join(paths.workDir, "README.md"), "agent version");
    expect((await publish(paths, policy, state, audit)).heldBack.map((h) => h.path)).toEqual(["README.md"]);
    await discardPath(paths, state, "README.md", audit);
    expect(await readFile(join(paths.workDir, "README.md"), "utf8")).toBe("readme");
    expect(await readFile(join(paths.realProject, "README.md"), "utf8")).toBe("readme");
    expect((await publish(paths, policy, state, audit)).heldBack).toEqual([]);
  });

  it("discard of a new file removes it from the copy", async () => {
    await writeFile(join(paths.workDir, "AGENTS.md"), "evil");
    await publish(paths, policy, state, audit);
    await discardPath(paths, state, "AGENTS.md", audit);
    expect(existsSync(join(paths.workDir, "AGENTS.md"))).toBe(false);
    expect((await publish(paths, policy, state, audit)).heldBack).toEqual([]);
  });

  it("a file that changes during the publish is held back, never published unseen", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    race.before = () => writeFile(join(paths.workDir, "src", "a.ts"), "something else"); // or a link to a file outside, which would be followed
    const report = await publish(paths, policy, state, audit);
    expect(report).toEqual({ applied: [], heldBack: [{ path: "src/a.ts", rule: "apply failed: the file changed during the publish" }], rejected: [] });
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a1");
    expect(await readdir(join(paths.realProject, "src"))).toEqual(["a.ts"]);
    race.before = undefined;
    expect((await publish(paths, policy, state, audit)).applied).toEqual(["src/a.ts"]); // offered again
  });

  it("a file that is deleted after the gate judged its edit is no deletion", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    // publish.applying is logged between the judging and the first write
    const report = await publish(paths, policy, state, (e) => { if (e.type === "publish.applying") rmSync(join(paths.workDir, "src", "a.ts")); });
    expect(report.heldBack).toEqual([{ path: "src/a.ts", rule: "apply failed: the file changed during the publish" }]);
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a1");
  });

  it("a change that cannot be written leaves nothing behind", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await mkdir(join(paths.realProject, "src", "b.ts")); // a folder is in the way of a new file
    await writeFile(join(paths.workDir, "src", "b.ts"), "b");
    await expect(applyPath(paths, state, "src/b.ts", audit)).rejects.toThrow();
    await applyPath(paths, state, "src/a.ts", audit);
    expect((await readdir(join(paths.realProject, "src"))).sort()).toEqual(["a.ts", "b.ts"]);
    expect(await readFile(join(paths.realProject, "src", "a.ts"), "utf8")).toBe("a2");
  });

  it("changes.patch holds every held-back change and applies with git", async () => {
    await writeFile(join(paths.workDir, "README.md"), "changed\n");
    await writeFile(join(paths.workDir, "AGENTS.md"), "new\n");
    await writeFile(join(paths.workDir, "logo.bin"), Buffer.from([0, 1, 2, 255]));
    await publish(paths, policy, state, audit);
    const patch = join(paths.metaDir, "review", "changes.patch");
    execFileSync("git", ["-c", "core.autocrlf=false", "apply", patch], { cwd: paths.realProject });
    expect(await readFile(join(paths.realProject, "README.md"), "utf8")).toBe("changed\n");
    expect(await readFile(join(paths.realProject, "AGENTS.md"), "utf8")).toBe("new\n");
    expect([...(await readFile(join(paths.realProject, "logo.bin")))]).toEqual([0, 1, 2, 255]);
    expect((await readdir(join(paths.metaDir, "review"))).sort()).toEqual(["changes.patch", "files", "report.json"]);
  });

  it.skipIf(process.platform === "win32")("a program that has the old file open never sees a half-written one", async () => {
    const old = await open(join(paths.realProject, "src", "a.ts"));
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await publish(paths, policy, state, audit);
    expect(await old.readFile("utf8")).toBe("a1");
    await old.close();
  });

  it.skipIf(process.platform === "win32")("a linked folder leads neither a publish nor a discard out, and does not stop the other files", async () => {
    const outside = join(root, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep"), "k");
    await symlink(outside, join(paths.realProject, "src", "dir")); // the user's own link
    await mkdir(join(paths.workDir, "src", "dir"));
    await writeFile(join(paths.workDir, "src", "dir", "x.ts"), "x");
    await writeFile(join(paths.workDir, "src", "z.ts"), "z");
    const report = await publish(paths, policy, state, audit);
    expect(report.applied).toEqual(["src/z.ts"]);
    expect(report.heldBack).toEqual([{ path: "src/dir/x.ts", rule: "apply failed: parent src/dir is not a plain folder" }]);
    await symlink(outside, join(paths.workDir, "link")); // the agent's
    await expect(discardPath(paths, state, "link/keep", audit)).rejects.toThrow(/not a plain folder/);
    await expect(applyPath(paths, state, "link", audit)).rejects.toThrow(/only regular files/);
    expect(await readdir(outside)).toEqual(["keep"]);
    expect(await readFile(join(outside, "keep"), "utf8")).toBe("k");
  });

  it.skipIf(process.platform === "win32")("links are copied as links, and a changed or deleted one is dropped", async () => {
    for (const name of ["l1", "l2"]) await symlink("a.ts", join(paths.realProject, "src", name));
    await rm(paths.workDir, { recursive: true });
    await mkdir(paths.workDir);
    state = { baseline: await copyProject(paths) };
    expect(await readlink(join(paths.workDir, "src", "l1"))).toBe("a.ts");
    for (const name of ["l1", "l2"]) await unlink(join(paths.workDir, "src", name));
    await symlink("/etc/passwd", join(paths.workDir, "src", "l1"));
    expect(await publish(paths, policy, state, audit)).toEqual({ applied: [], heldBack: [], rejected: ["src/l1", "src/l2"] });
    for (const name of ["l1", "l2"]) expect(await readlink(join(paths.realProject, "src", name))).toBe("a.ts");
  });

  it.skipIf(process.platform === "win32")("an executable stays one in the copy and in the project, and its changes are not held back", async () => {
    const real = join(paths.realProject, "src", "run.sh");
    await writeFile(real, "1");
    await chmod(real, 0o755);
    await rm(paths.workDir, { recursive: true });
    await mkdir(paths.workDir);
    state = { baseline: await copyProject(paths) };
    expect((await publish(paths, policy, state, audit)).applied).toEqual([]);
    await writeFile(join(paths.workDir, "src", "run.sh"), "2");
    expect((await publish(paths, policy, state, audit)).applied).toEqual(["src/run.sh"]);
    expect((await stat(real)).mode & 0o777).toBe(0o755);
  });
});
