// /tbound on must not say "on" when the system does not let the sandbox start.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../../src/core/session.ts";

const wrapped = vi.hoisted(() => ({ command: "" }));
vi.mock("@anthropic-ai/sandbox-runtime", () => ({ SandboxManager: {
  isSupportedPlatform: () => true, initialize: async () => {}, reset: async () => {}, wrapWithSandbox: async () => wrapped.command,
  getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
} }));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" }));

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "tbound-start-")); mkdirSync(join(root, "project")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const start = () => Session.start({ realProject: join(root, "project"), policy: { sessionRoot: join(root, "sessions") } });

it.skipIf(process.platform === "win32")("refuses to start, says why, and copies nothing", async () => {
  wrapped.command = "echo 'bwrap: Creating new namespace failed' >&2; exit 1";
  await expect(start()).rejects.toThrow("the sandbox does not work on this system: bwrap: Creating new namespace failed");
  expect(readdirSync(join(root, "sessions", readdirSync(join(root, "sessions"))[0]!))).not.toContain("work");
});

it.skipIf(process.platform === "win32")("starts when a command runs", async () => {
  wrapped.command = "true";
  await (await start()).finish();
});
