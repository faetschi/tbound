// All contracts of the core in one place. The core never imports Pi: a second harness
// adapter must be able to reuse src/core unchanged.

export type SessionPaths = {
  sessionId: string;
  realProject: string;
  metaDir: string; // audit log, baseline, review/. Denied to the sandbox.
  workDir: string; // the project copy. Writable in the sandbox.
  tmpDir: string; // HOME and TMPDIR of every command. Writable in the sandbox.
};

// Everything tbound does that a user might want different. Defaults: defaults.ts. Loading: config.ts.
export type TextRule = { id: string; pattern: string; reason: string }; // pattern: a JavaScript regular expression

export type Policy = {
  autoStart: boolean; // govern from the first prompt. false: Pi starts normal, /tbound on turns tbound on
  conditionId: string; // label in the audit log: "standalone", or "TB-01".."TB-06" in thesis runs (see proposal.md)
  decider: DeciderName; // which decider checks each command (registry: deciders.ts)
  rules: TextRule[]; // used by the "rules" decider
  tools: string[]; // the fixed tool list. The adapter must govern every one of them.
  allowedPaths: string[]; // globs the gate publishes to the real project
  riskyPaths: string[]; // globs that are always held back for review: files that act later
  setAsideNewExecutable: boolean;
  setAsideDeletions: string[]; // globs: deleting a matching file is held back (thesis: ["**/tests/**"])
  publish: "each-run" | "end"; // standalone: each-run. Thesis runs: end.
  network: { allowedDomains: string[] }; // domains commands may reach. Empty: no network.
  extraDenyRead: string[]; // more paths commands may not read (the home folder, real project and log are always denied)
  envPassthrough: string[]; // variables copied from Pi into each command; nothing else crosses
  extraEnv: Record<string, string>; // fixed variables for each command (GOMODCACHE, NODE_PATH, ...)
  srt: Record<string, unknown>; // extra sandbox-runtime settings, e.g. { "enableWeakerNestedSandbox": true }
  shell: string; // shell that runs each command inside the sandbox
  commandTimeoutMs: number;
  maxOutputBytes: number;
  copyDir: string; // where the copy lives. "" = inside the session folder. Lab: "/testbed" or "/app", empty or missing
  sessionRoot: string; // where copies and logs go. "" = <system temp>/tbound
  promptNote: string; // appended to the system prompt so the model knows the rules. "" = none
};

// ---- Deciding ------------------------------------------------------------------------

export type DeciderName = "allow-all" | "rules" | "llm-judge" | "classifier" | "composite";

export type Usage = { latencyMs: number; inputTokens?: number; outputTokens?: number; costUsd?: number };

export type Decision = {
  allow: boolean;
  decider: DeciderName;
  ruleId?: string;
  reason: string;
  score?: number;
  usage: Usage;
};

export type DeciderContext = { cwd: string; policy: Policy; signal?: AbortSignal };

export type Decider = {
  name: DeciderName;
  decide(command: string, ctx: DeciderContext): Promise<Decision>;
};

// ---- Running one command ---------------------------------------------------------------

export type ExecOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  onData?: (chunk: Buffer) => void; // stdout and stderr, interleaved, already byte-capped
};

// Output is streamed through onData and not repeated here. The audit log keeps byte counts only.
export type ExecResult =
  | { denied: true; decision: Decision }
  | {
      denied: false;
      decision: Decision;
      exitCode: number; // 128 + signal on kill. -1 when the sandbox failed (fail closed).
      timedOut: boolean;
      truncated: boolean;
      violations: string[]; // sandbox violation lines, for blocked-work attribution
      durationMs: number;
    };

// ---- Copy, gate, publish ---------------------------------------------------------------

export type ManifestEntry =
  | { kind: "file"; size: number; mode: number; sha256: string }
  | { kind: "symlink"; target: string }
  | { kind: "other"; fileType: string };

export type Manifest = Record<string, ManifestEntry>; // key: path relative to the project root

export type Change =
  | { kind: "added"; path: string; next: ManifestEntry }
  | { kind: "deleted"; path: string; prev: ManifestEntry }
  | { kind: "modified"; path: string; prev: Extract<ManifestEntry, { kind: "file" }>; next: Extract<ManifestEntry, { kind: "file" }> }
  | { kind: "typeChanged"; path: string; prev: ManifestEntry; next: ManifestEntry };

export type Verdict = { kind: "apply" | "setAside" | "reject"; rule: string };

export type HeldBack = { path: string; rule: string };

export type PublishReport = {
  applied: string[]; // paths written to the real project by this call
  heldBack: HeldBack[]; // waiting in meta/review/ for a person (recomputed on every call)
  rejected: string[]; // never applied: symlinks, special files (recomputed on every call)
};

// Gate state that survives between settle() calls. After each apply the entry moves to the
// published version, so the next diff only shows what changed since then.
export type PublishState = { baseline: Manifest };

// ---- Audit log (meta/audit.jsonl, one JSON object per line) ------------------------------------

export type AuditEvent =
  | { type: "session.started"; conditionId: string; realProject: string; workDir: string; gitCommit?: string }
  | { type: "session.aborted"; reason: string; visibleTools?: string[] }
  | { type: "command.decided"; command: string; decision: Decision }
  | { type: "command.executed"; command: string; exitCode: number; timedOut: boolean; truncated: boolean; violations: string[]; durationMs: number }
  | { type: "agent.usage"; model: string; turns: number; inputTokens: number; outputTokens: number; costUsd: number; durationMs: number }
  | { type: "publish.classified"; path: string; changeKind: Change["kind"]; verdict: Verdict }
  | { type: "publish.applying"; count: number }
  | { type: "publish.applied"; path: string; action: "write" | "delete" }
  | { type: "publish.discarded"; path: string } // a person rejected a held-back change; the copy got the real file back
  | { type: "session.finished"; applied: number; heldBack: number; rejected: number; durationMs: number };

export type AuditSink = (event: AuditEvent) => void; // adds seq, ts, sessionId, conditionId and appends
