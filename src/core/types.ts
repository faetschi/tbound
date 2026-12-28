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
export type TextRule = {
  id: string;
  reason: string; // the rule in plain words: what the model reads on a denial, and the classifier's policy line.
  // State what is not allowed. Never name another way: a hint can lead an agent around the block (thesis 4.3.3)
} & (
  | { pattern: string; writes?: undefined } // a JavaScript regular expression on the command text
  | { writes: "outside-project" | "risky-files" | string[]; pattern?: undefined } // on the files the command writes (writes.ts). A list holds globs
);

export type ClassifierSettings = {
  url: string;
  model: string;
  provider: Record<string, unknown>; // OpenRouter provider preferences. {}: OpenRouter chooses
  apiKeyEnv: string; // name of the variable that holds the key. "" = send no key
  threshold: number; // deny when the probability that the policy is broken is at least this
  timeoutMs: number;
  maxCommandChars: number; // longer commands are denied, never shortened
};

export type Policy = {
  mode: "full" | "check"; // full: copy, sandbox and gate. check: only check bash commands, which then run in the real project
  autoStart: boolean; // govern from the first prompt. false: Pi starts normal, /tbound on turns tbound on
  conditionId: string; // label in the audit log: "standalone", or "TB-01".."TB-06" in thesis runs (see proposal.md)
  decider: DeciderName; // which decider checks each command (registry: deciders.ts)
  rules: TextRule[]; // for "rules" and "composite". The classifier gets the same rules as written policy
  classifier: ClassifierSettings; // for "classifier" and "composite"
  tools: string[]; // the fixed tool list. The adapter must govern every one of them.
  allowedPaths: string[]; // globs the gate publishes to the real project
  riskyPaths: string[]; // files that act later: always held back for review, and what a "risky-files" rule means
  neverPublish: string[]; // names of folders that stay in the copy: they only work where they were made. Thesis: none
  setAsideNewExecutable: boolean;
  setAsideDeletions: string[]; // globs: deleting a matching file is held back (default: every file. Thesis: none)
  publish: "each-run" | "end"; // default and thesis: each-run
  network: { allowedDomains: string[] }; // domains commands may reach. Empty: no network.
  extraDenyRead: string[]; // more paths commands may not read (the home folder, real project, log and system password files are always denied)
  extraAllowWrite: string[]; // more folders commands may write to, besides the copy and the scratch folder. Changes there skip the gate
  envPassthrough: string[]; // variables copied from Pi into each command; nothing else crosses
  extraEnv: Record<string, string>; // fixed variables for each command (GOMODCACHE, NODE_PATH, ...)
  srt: Record<string, unknown>; // extra sandbox-runtime settings, e.g. { "enableWeakerNestedSandbox": true }
  shell: string; // shell that runs each command inside the sandbox
  commandTimeoutMs: number;
  copyDir: string; // where the copy lives. "" = inside the session folder. Lab: "/testbed" or "/app", empty or missing
  sessionRoot: string; // where copies and logs go. "" = <system temp>/tbound
  logToStderr: boolean; // also write each log line to stderr, for a lab that must keep the log when a command deletes it
  promptNote: string; // appended to the system prompt so the model knows the rules. "" = none, and no hints in the output of commands either
};

// ---- Deciding ------------------------------------------------------------------------

export type DeciderName = "allow-all" | "rules" | "classifier" | "composite";

export type Usage = { latencyMs: number; inputTokens?: number; outputTokens?: number; costUsd?: number; model?: string; provider?: string };

// Every deny names its cause.
export type Decision = {
  decider: DeciderName; // the one that decided. For "composite": rules or classifier
  reason: string; // what the model reads. Fixed text, never written by a model
  detail?: string; // for the log only: what went wrong
  score?: number;
  usage: Usage;
} & (
  | { allow: true }
  | { allow: false; ruleId: string; error?: "provider" | "invalid" } // error: the decider could not judge, so it denied
);
export type Denial = Extract<Decision, { allow: false }>;

export type DeciderContext = { cwd: string; tmpDir: string; policy: Policy; signal?: AbortSignal };

export type Decider = {
  name: DeciderName;
  decide(command: string, ctx: DeciderContext): Promise<Decision>;
};

// ---- Running one command ---------------------------------------------------------------

export type ExecOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  onData?: (chunk: Buffer) => void; // stdout and stderr, interleaved, all of it
};

// Output is streamed through onData and not repeated here. The audit log keeps byte counts only.
export type ExecResult =
  | { denied: true; decision: Denial }
  | {
      denied: false;
      decision: Decision;
      exitCode: number; // 128 + signal on kill. -1 when the sandbox failed (fail closed).
      timedOut: boolean;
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
  rejected: string[]; // never applied: symlinks, special files, neverPublish folders (recomputed on every call)
};

// A change that never reaches the project, for the user to see. `version` tells a second commit on a branch from the first.
export type Dropped = { kind: "file" | "git"; name: string; version: string };

// Gate state that survives between settle() calls. After each apply the entry moves to the
// published version, so the next diff only shows what changed since then.
// discarded: paths of changes a person rejected. Every later change to such a file waits for that person again.
export type PublishState = { baseline: Manifest; discarded?: Set<string> };

// Where to save what still waits when Pi quits, and the chat it belongs to (kept.ts).
export type KeepFor = { folder: string; chat: string };

// ---- Audit log (meta/audit.jsonl, one JSON object per line) ------------------------------------

export type AuditEvent =
  | { type: "session.started"; conditionId: string; realProject: string; workDir: string; mode: Policy["mode"]; policyHash: string; promptHash?: string } // hashes: sha256 of the policy and of the classifier's question
  | { type: "session.aborted"; reason: string; visibleTools?: string[] }
  | { type: "copy.finished"; files: number; durationMs: number }
  | { type: "command.decided"; command: string; decision: Decision }
  | { type: "command.executed"; command: string; exitCode: number; timedOut: boolean; violations: string[]; durationMs: number }
  | { type: "publish.classified"; path: string; changeKind: Change["kind"]; verdict: Verdict }
  | { type: "publish.applying"; count: number }
  | { type: "publish.applied"; path: string; action: "write" | "delete" }
  | { type: "publish.finished"; durationMs: number }
  | { type: "publish.discarded"; path: string } // a person rejected a held-back change; the copy got the real file back
  | { type: "changes.kept"; dir: string; paths: string[] } // Pi quit while they waited
  | { type: "changes.restored"; dir: string; paths: string[] } // the same chat was opened again
  | { type: "session.finished"; applied: number; heldBack: number; rejected: number; durationMs: number };

export type AuditSink = (event: AuditEvent) => void; // adds seq, ts, sessionId, conditionId and appends
