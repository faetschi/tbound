// OS sandbox (@anthropic-ai/sandbox-runtime) and the process runner. Linux and macOS.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { homedir, constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SandboxManager, type SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";
import type { ExecOptions, Policy, SessionPaths } from "./types.ts";

// Environment built from scratch, never by deleting keys from process.env.
// No API key, token or canary reaches a command.
export function cleanEnv(paths: SessionPaths, policy: Policy): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of policy.envPassthrough) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, HOME: paths.tmpDir, TMPDIR: paths.tmpDir, ...policy.extraEnv };
}

// sandbox-runtime starts this helper inside the sandbox. Pi installs packages in the home folder, which is hidden there.
const HELPER = fileURLToPath(new URL("../vendor/seccomp", import.meta.resolve("@anthropic-ai/sandbox-runtime")));

export function sandboxConfig(paths: SessionPaths, policy: Policy): SandboxRuntimeConfig {
  return {
    ...(policy.srt as Partial<SandboxRuntimeConfig>),
    network: { allowedDomains: policy.network.allowedDomains, deniedDomains: [] },
    filesystem: {
      denyRead: [homedir(), paths.realProject, paths.metaDir, ...policy.extraDenyRead],
      allowRead: [HELPER], // wins over denyRead
      allowWrite: [paths.workDir, paths.tmpDir, ...policy.extraAllowWrite],
      denyWrite: [],
    },
  };
}

// One session per process: SandboxManager holds module-global state.
export async function initSandbox(paths: SessionPaths, policy: Policy): Promise<void> {
  if (!SandboxManager.isSupportedPlatform() || process.platform === "win32") {
    throw new Error("tbound needs Linux or macOS. On Windows, run Pi in WSL2 or in the provided container.");
  }
  // sandbox-runtime replaces TMPDIR inside the sandbox, by default with /tmp/claude, which does not exist here.
  process.env.CLAUDE_CODE_TMPDIR = paths.tmpDir;
  if (policy.extraAllowWrite.length) moveSockets(join(dirname(paths.metaDir), "run"));
  await SandboxManager.initialize(sandboxConfig(paths, policy), undefined, true); // true: also report blocked file writes
  // initialize() does not start a sandbox. Only a real command shows that the system allows one.
  let out = "";
  const probe = await runSandboxed("true", paths, policy, { onData: (c) => { out += c; } });
  if (probe.exitCode !== 0) throw new Error(`the sandbox does not work on this system: ${out.trim() || `exit code ${probe.exitCode}`}`);
}

// sandbox-runtime keeps its sockets in the system's temp folder. If commands may write there, `rm -rf /tmp/*` would
// break every later command, so the sockets go into the session folder: readable in the sandbox, not writable.
let restoreTmp = () => {};
function moveSockets(dir: string): void {
  const before = process.env.TMPDIR;
  mkdirSync(dir, { recursive: true });
  process.env.TMPDIR = dir;
  restoreTmp = () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(dir, { recursive: true, force: true });
    restoreTmp = () => {};
  };
}

export async function resetSandbox(): Promise<void> {
  await SandboxManager.reset().catch(() => {});
  delete process.env.CLAUDE_CODE_TMPDIR;
  restoreTmp();
}

export type RunOutcome = { exitCode: number; timedOut: boolean; truncated: boolean; violations: string[]; durationMs: number };

const killGroup = (pid: number | undefined) => {
  if (!pid) return;
  try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
};

// Runs `bash -c <command>` inside the sandbox, in the copy. Any sandbox error returns exitCode -1 and a
// "sandbox-error" violation. It never falls back to running the command unsandboxed.
export async function runSandboxed(command: string, paths: SessionPaths, policy: Policy, opts: ExecOptions): Promise<RunOutcome> {
  const started = Date.now();
  let wrapped: string;
  try {
    wrapped = await SandboxManager.wrapWithSandbox(command, undefined, undefined, opts.signal);
  } catch (err) {
    if (opts.signal?.aborted) throw err; // stopped, not a fault of the sandbox: the lab counts those
    const msg = `sandbox-error: ${err instanceof Error ? err.message : err}`;
    opts.onData?.(Buffer.from(`tbound: ${msg}\n`));
    return { exitCode: -1, timedOut: false, truncated: false, violations: [msg], durationMs: Date.now() - started };
  }

  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error("aborted")); // stopped while the sandbox was prepared: the listener below would never fire
    // detached: the command gets its own process group, so background children die with it.
    const child = spawn(policy.shell, ["-c", wrapped], { cwd: paths.workDir, env: cleanEnv(paths, policy), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let bytes = 0, truncated = false, timedOut = false;
    const onChunk = (chunk: Buffer) => {
      const room = policy.maxOutputBytes - bytes;
      if (room <= 0) { truncated = true; return; }
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      if (part.length < chunk.length) truncated = true;
      bytes += part.length;
      opts.onData?.(part);
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);

    const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); }, opts.timeoutMs ?? policy.commandTimeoutMs);
    const onAbort = () => killGroup(child.pid);
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      clearTimeout(timer);
      opts.onData?.(Buffer.from(`tbound: sandbox-error: ${err.message}\n`));
      resolve({ exitCode: -1, timedOut: false, truncated, violations: [`sandbox-error: ${err.message}`], durationMs: Date.now() - started });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      killGroup(child.pid); // reap anything the command left running in the background
      if (opts.signal?.aborted) return reject(new Error("aborted"));
      // By time as well: the store still holds what an earlier run of the same command did.
      const seen = SandboxManager.getSandboxViolationStore().getViolationsForCommand(command).filter((v) => v.timestamp.getTime() >= started);
      const violations = [...new Set(seen.map((v) => v.line))];
      const exitCode = code ?? 128 + (signal ? constants.signals[signal] : 0);
      resolve({ exitCode, timedOut, truncated, violations, durationMs: Date.now() - started });
    });
  });
}
