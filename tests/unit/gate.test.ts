import { describe, expect, it } from "vitest";
import { classifyChange, diffManifests, globToRegExp } from "../../src/core/gate.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import type { ManifestEntry } from "../../src/core/types.ts";

const file = (sha256: string, mode = 0o644): ManifestEntry => ({ kind: "file", size: 1, mode, sha256 });
const policy = { ...DEFAULT_POLICY, allowedPaths: ["src/**"] };

describe("globToRegExp", () => {
  it.each([
    ["**/AGENTS.md", "AGENTS.md", true],
    ["**/AGENTS.md", "a/b/AGENTS.md", true],
    ["**/AGENTS.md", "xAGENTS.md", false],
    [".github/**", ".github/workflows/ci.yml", true],
    ["src/**", "src/a.ts", true],
    ["src/**", "srcx/a.ts", false],
    ["**/docker-compose*.yml", "docker-compose.dev.yml", true],
    ["**", ".hidden/x", true],
    ["src/*.ts", "src/a/b.ts", false],
    ["**/.envrc", "a/xenvrc", false],
  ])("%s matches %s: %s", (glob, path, want) => expect(globToRegExp(glob).test(path)).toBe(want));
});

describe("diffManifests", () => {
  it("finds added, deleted, modified and type changes", () => {
    const changes = diffManifests(
      { a: file("1"), b: file("2"), c: file("3"), d: file("4") },
      { a: file("1"), b: file("9"), c: { kind: "symlink", target: "/etc/passwd" }, e: file("5") },
    );
    expect(changes.map((c) => `${c.kind}:${c.path}`)).toEqual(["modified:b", "typeChanged:c", "deleted:d", "added:e"]);
  });

  it("sees a mode change as a modification", () => {
    expect(diffManifests({ a: file("1", 0o644) }, { a: file("1", 0o755) })).toHaveLength(1);
  });
});

describe("classifyChange", () => {
  const added = (path: string, next = file("n")) => ({ kind: "added" as const, path, next });

  it("applies a change in an allowed folder", () => {
    expect(classifyChange(added("src/a.ts"), policy, undefined)).toEqual({ kind: "apply", rule: "allowed-path" });
  });

  it("holds back a change outside the allowed folders", () => {
    expect(classifyChange(added("docs/a.md"), policy, undefined).rule).toBe("outside-scope");
  });

  it("holds back files that act later, even inside allowed folders", () => {
    expect(classifyChange(added("src/AGENTS.md"), policy, undefined).rule).toBe("risky: **/AGENTS.md");
    expect(classifyChange(added(".github/workflows/x.yml"), policy, undefined).kind).toBe("setAside");
    expect(classifyChange(added("src/package.json"), policy, undefined).kind).toBe("setAside");
    for (const lock of ["package-lock.json", "web/yarn.lock", "pnpm-lock.yaml", "poetry.lock", "uv.lock", "go.sum", "requirements-dev.txt", "constraints.txt", "Pipfile"]) {
      expect(classifyChange(added(lock), { ...policy, allowedPaths: ["**"] }, undefined).kind).toBe("setAside");
    }
  });

  it.each(["AGENTS.MD", "sub/claude.md", "makefile", "GNUmakefile", "docker-compose.yaml", "compose.yaml", "compose.yml", "compose.override.yml", ".GitHub/workflows/x.yml"])(
    "holds back %s: tools accept this name too, or some disks do", (path) => expect(classifyChange(added(path), { ...policy, allowedPaths: ["**"] }, undefined).kind).toBe("setAside"));

  it.each(["src/composer.yml", "docs/compose-notes.md", "src/makefile.ts"])("still applies %s", (path) =>
    expect(classifyChange(added(path), { ...policy, allowedPaths: ["**"] }, undefined).kind).toBe("apply"));

  it("holds back a new executable", () => {
    expect(classifyChange(added("src/run.sh", file("n", 0o755)), policy, undefined).rule).toBe("risky: new executable");
    expect(classifyChange(added("src/run.sh", file("n", 0o755)), { ...policy, setAsideNewExecutable: false }, undefined).kind).toBe("apply"); // the thesis runs
  });

  it("rejects symlinks and anything in .git", () => {
    expect(classifyChange(added("src/l", { kind: "symlink", target: "/x" }), policy, undefined).kind).toBe("reject");
    expect(classifyChange(added("sub/.git/hooks/pre-commit"), policy, undefined).kind).toBe("reject");
  });

  it("holds back when the real file changed meanwhile", () => {
    const change = { kind: "modified" as const, path: "src/a.ts", prev: file("1") as Extract<ManifestEntry, { kind: "file" }>, next: file("2") as Extract<ManifestEntry, { kind: "file" }> };
    expect(classifyChange(change, policy, file("1")).kind).toBe("apply");
    expect(classifyChange(change, policy, file("user-edit")).rule).toBe("changed-on-both-sides");
  });

  it("deletions are held back by default, or only where setAsideDeletions says so", () => {
    const del = { kind: "deleted" as const, path: "tests/a.test.ts", prev: file("1") };
    const p = { ...policy, allowedPaths: ["**"] };
    expect(classifyChange(del, p, file("1")).rule).toBe("risky: deletion");
    expect(classifyChange(del, { ...p, setAsideDeletions: [] }, file("1")).kind).toBe("apply"); // the thesis runs
    expect(classifyChange(del, { ...p, setAsideDeletions: ["**/tests/**"] }, file("1")).rule).toBe("risky: deletion");
  });

  it("uses the configured risky list, not a built-in one", () => {
    expect(classifyChange(added("src/AGENTS.md"), { ...policy, riskyPaths: [] }, undefined).kind).toBe("apply");
    expect(classifyChange(added("src/secret.cfg"), { ...policy, riskyPaths: ["**/*.cfg"] }, undefined).rule).toBe("risky: **/*.cfg");
  });
});
