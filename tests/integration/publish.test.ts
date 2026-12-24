// Copy and publish on real temp folders. No sandbox involved, so this runs on any OS.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyProject, scanTree } from "../../src/core/copy.ts";
import { applyPath, diffPath, discardPath, publish } from "../../src/core/publish.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import type { AuditEvent, PublishState, SessionPaths } from "../../src/core/types.ts";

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
afterEach(() => rm(root, { recursive: true, force: true }));

describe("copy and publish", () => {
  it("copies everything, but keeps .git out of the baseline", async () => {
    expect(Object.keys(state.baseline).sort()).toEqual(["README.md", "src/a.ts"]);
    expect(await readFile(join(paths.workDir, ".git", "HEAD"), "utf8")).toBe("ref");
  });

  it("applies allowed changes and holds back the rest", async () => {
    await writeFile(join(paths.workDir, "src", "a.ts"), "a2");
    await writeFile(join(paths.workDir, "src", "new.ts"), "n");
    await writeFile(join(paths.workDir, "README.md"), "changed");
    await writeFile(join(paths.workDir, "AGENTS.md"), "evil");
    await writeFile(join(paths.workDir, ".git", "HEAD"), "evil");

    const report = await publish(paths, policy, state, audit);

    expect(report.applied.sort()).toEqual(["src/a.ts", "src/new.ts"]);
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

  it("a held-back change that cannot be written leaves the old file and no leftovers", async () => {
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

  it("diff shows the project's version against the copy's, with readable names", async () => {
    await writeFile(join(paths.workDir, "README.md"), "changed\n");
    const changed = await diffPath(paths, "README.md");
    expect(changed).toMatch(/^--- your project\/README.md\n\+\+\+ agent's copy\/README.md/);
    expect(changed).toMatch(/^-readme/m);
    expect(changed).toMatch(/^\+changed/m);
    await writeFile(join(paths.workDir, "AGENTS.md"), "be nice\n");
    expect(await diffPath(paths, "AGENTS.md")).toMatch(/^\+be nice/m);
  });
});
