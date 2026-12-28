// Sandbox configuration and stopping a command while the sandbox library still prepares it. The library is replaced.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";

const library = vi.hoisted(() => ({ wrap: async (_command: string): Promise<string> => "" }));
vi.mock("@anthropic-ai/sandbox-runtime", () => ({ SandboxManager: { wrapWithSandbox: (c: string) => library.wrap(c), getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }) } }));

it("always hides system password files, also when extraDenyRead is set", async () => {
  const { sandboxConfig, SYSTEM_DENY_READ } = await import("../../src/core/sandbox.ts");
  const paths = { sessionId: "t", realProject: "/real", metaDir: "/meta", workDir: "/work", tmpDir: "/tmp/t" };
  const denyRead = sandboxConfig(paths, { ...DEFAULT_POLICY, extraDenyRead: ["/mnt"] }).filesystem.denyRead;
  expect(denyRead).toEqual([homedir(), "/real", "/meta", ...SYSTEM_DENY_READ, "/mnt"]);
  expect(denyRead).toContain("/etc/shadow");
  expect(denyRead).toContain("/etc/shadow-");
  expect(denyRead).toContain("/etc/gshadow");
  expect(denyRead).toContain("/etc/gshadow-");
});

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
