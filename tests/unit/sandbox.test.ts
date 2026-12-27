// A command that is stopped while the sandbox library still prepares it. The library is replaced.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";

const library = vi.hoisted(() => ({ wrap: async (_command: string): Promise<string> => "" }));
vi.mock("@anthropic-ai/sandbox-runtime", () => ({ SandboxManager: { wrapWithSandbox: (c: string) => library.wrap(c), getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }) } }));

it.each([
  ["the library stops too", async () => { throw new Error("aborted"); }],
  ["the library goes on", async () => "echo x > ran.txt"],
])("never starts, and is no sandbox error: %s", async (_name, wrap) => {
  const { runSandboxed } = await import("../../src/core/sandbox.ts");
  const workDir = mkdtempSync(join(tmpdir(), "tbound-sandbox-"));
  const stop = new AbortController();
  library.wrap = async () => { stop.abort(); return wrap(); };
  const paths = { sessionId: "t", realProject: "/real", metaDir: "/meta", workDir, tmpDir: workDir };
  await expect(runSandboxed("x", paths, DEFAULT_POLICY, { signal: stop.signal })).rejects.toThrow("aborted");
  expect(existsSync(join(workDir, "ran.txt"))).toBe(false);
  rmSync(workDir, { recursive: true });
});
