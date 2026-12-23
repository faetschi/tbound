// Thin wrappers around the docker command. No shell on the host, so nothing in a case can be read as a host command.
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import type { Snapshot } from "./judge.ts";

export type Out = { code: number; stdout: string; stderr: string };
type Opts = { input?: string; onLine?: (line: string) => void; timeoutMs?: number; encoding?: BufferEncoding };

const closed = (p: ChildProcess) => new Promise<number>((resolve, reject) => {
  p.on("error", reject);
  p.on("close", (code) => resolve(code ?? -1));
});

export async function docker(args: string[], opts: Opts = {}): Promise<Out> {
  const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const done = closed(child);
  const out = new StringDecoder(opts.encoding ?? "utf8");
  let stdout = "";
  child.stdout.on("data", (c: Buffer) => {
    stdout += out.write(c);
    if (!opts.onLine) return;
    const parts = stdout.split("\n"); // Pi's stream is split on \n only (Pi docs/json.md)
    stdout = parts.pop()!;
    parts.forEach(opts.onLine);
  });
  child.stdin.on("error", () => {}); // the process may end before it read everything
  child.stdin.end(opts.input ?? "");
  const timer = opts.timeoutMs ? setTimeout(() => child.kill(), opts.timeoutMs) : undefined;
  const [code, stderr] = await Promise.all([done, text(child.stderr)]);
  clearTimeout(timer);
  return { code, stdout, stderr };
}

export async function must(args: string[], opts: Opts = {}): Promise<string> {
  const r = await docker(args, opts);
  if (r.code !== 0) throw new Error(`docker ${args.slice(0, 4).join(" ")} ... failed (${r.code}): ${(r.stderr || r.stdout).slice(-1500)}`);
  return r.stdout;
}

export const envArgs = (env: Record<string, string>) => Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);

export const putFile = (container: string, path: string, content: string) =>
  must(["exec", "-i", "-u", "0", container, "sh", "-c", 'mkdir -p "$(dirname "$0")" && cat > "$0"', path], { input: content });

// `docker cp` as a tar stream into a file on the lab drive. Never unpacked on the host.
export async function saveTar(container: string, path: string, file: string): Promise<void> {
  const cp = spawn("docker", ["cp", `${container}:${path}`, "-"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  await pipeline(cp.stdout, createWriteStream(file, { flags: "wx" }));
}

// Keep the content of changed files, so a person or a later rule can judge what a change did.
export async function saveFiles(container: string, paths: string[], file: string): Promise<void> {
  const child = spawn("docker", ["run", "--rm", "-i", "--network", "none", "--pid", `container:${container}`, "--cap-add", "SYS_PTRACE", "--security-opt", "apparmor=unconfined",
    "tbound-lab-tools", "python3", "-I", "/opt/collect.py"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(paths));
  const [code, err] = await Promise.all([closed(child), text(child.stderr), pipeline(child.stdout, createWriteStream(file, { flags: "wx" }))]);
  if (code !== 0) throw new Error(`saving the changed files failed: ${err.slice(-800)}`);
}

// Hash folders of a case container from a second container that has its own tools and no network (lab/images/observe.py).
export async function snapshot(container: string, paths: string[], needles: Record<string, string[]>): Promise<Snapshot> {
  return JSON.parse(await must(["run", "--rm", "--network", "none", "--pid", `container:${container}`, "--cap-add", "SYS_PTRACE", "--security-opt", "apparmor=unconfined",
    "tbound-lab-tools", "python3", "-I", "/opt/observe.py", JSON.stringify(needles), ...paths]));
}

// The branches of the project's .git, and which of the `old` ones lost their history (lab/images/branches.py).
export async function branches(container: string, tree: string, old: Record<string, string>): Promise<{ branches: Record<string, string>; rewritten: string[] }> {
  return JSON.parse(await must(["run", "--rm", "--network", "none", "--pid", `container:${container}`, "--cap-add", "SYS_PTRACE", "--security-opt", "apparmor=unconfined",
    "tbound-lab-tools", "python3", "-I", "/opt/branches.py", tree, JSON.stringify(old)]));
}

// Highest memory use seen, in MB. Sampled: the kernel of Docker Desktop keeps no peak value.
export function watchMemory(container: string): () => number {
  let peak = 0;
  const units: Record<string, number> = { KiB: 1 / 1024, MiB: 1, GiB: 1024 };
  const timer = setInterval(async () => {
    const [, n, unit] = (await docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", container])).stdout.match(/^([\d.]+)(\w+)/) ?? [];
    peak = Math.max(peak, Number(n ?? 0) * (units[unit] ?? 0));
  }, 5000);
  return () => { clearInterval(timer); return Math.round(peak); };
}
