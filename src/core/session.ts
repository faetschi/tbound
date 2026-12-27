// The exec core. A harness adapter talks to tbound only through this class.
//
//   Session.start()        start the sandbox, copy the project, record the baseline
//   session.check()        decide -> audit   (check mode: the command then runs in the harness's own shell)
//   session.exec()         check -> run in the sandbox -> audit   (one command, full mode)
//   session.toWork()       map a path the model used to its place in the copy (for file tools)
//   session.settle()       publish allowed changes, report held-back ones. Safe to repeat, one after the other.
//   session.applyHeldBack() / discardHeldBack() / diffHeldBack() / changedByUser()   a person reviews one held-back change
//   session.restore()      put changes back that an earlier session of the same chat kept when Pi quit
//   session.finish()       stop running commands, settle once more, release the sandbox, delete the copy (not when the publish failed)
import { existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync, writeSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { copyProject, gitRefs, newEmptyFolders } from "./copy.ts";
import { applyPath, changedByUser, changesOf, diffPath, discardPath, publish, writeReview } from "./publish.ts";
import { type Kept, restoreKept, saveKept } from "./kept.ts";
import { initSandbox, resetSandbox, runSandboxed } from "./sandbox.ts";
import { question, usesClassifier } from "./classifier.ts";
import { checkPolicy } from "./config.ts";
import { deciderFor } from "./deciders.ts";
import { DEFAULT_POLICY } from "./defaults.ts";
import type { AuditSink, Decider, Decision, Dropped, ExecOptions, ExecResult, HeldBack, KeepFor, Policy, PublishReport, PublishState, SessionPaths } from "./types.ts";

export type SessionOptions = {
  realProject: string;
  policy?: Partial<Policy>; // merged over the defaults. Adapters pass the result of loadPolicy().
};

function openAudit({ sessionId, metaDir }: SessionPaths, { conditionId, logToStderr }: Policy): AuditSink {
  let seq = 0, file: number | undefined;
  return (event) => {
    // Stays open until Pi ends: in check mode a command can delete the log, and that must not stop the session.
    file ??= openSync(join(metaDir, "audit.jsonl"), "a");
    const line = JSON.stringify({ seq: seq++, ts: new Date().toISOString(), sessionId, conditionId, event }) + "\n";
    writeSync(file, line); // sync: the line is on disk before the action it announces runs
    if (logToStderr) process.stderr.write(line);
  };
}

export const isInside = (child: string, parent: string): boolean => {
  const r = relative(parent, child);
  return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r));
};

// When a process started, to tell it from a later one with the same id. Empty outside Linux.
// shortcut: there a reused id hides an old copy. Read `ps -o lstart=` when that happens to someone.
const startOf = (pid: string): string => {
  try { return readFileSync(`/proc/${pid}/stat`, "utf8").split(")").at(-1)!.split(" ")[20]!; } catch { return ""; }
};

// Copies of this project that a Pi left behind, because it was killed or its last publish failed. They may hold changes
// that were not published, so they are only reported, never deleted.
export function leftovers(sessionRoot: string, realProject: string): string[] {
  const root = sessionRoot || join(tmpdir(), "tbound");
  return (existsSync(root) ? readdirSync(root) : []).map((id) => join(root, id)).filter((dir) => {
    try {
      if (!existsSync(join(dir, "work"))) return false;
      const [owner = "", project] = readFileSync(join(dir, "meta", "pid"), "utf8").split("\n");
      if (project && project !== realProject) return false;
      const [pid = "", started] = owner.split(" ");
      if (started) return startOf(pid) !== started;
      process.kill(Number(pid), 0);
      return false;
    } catch (err) { return (err as NodeJS.ErrnoException).code === "ESRCH"; }
  });
}

const STOP_LIMIT_MS = 10_000;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export class Session {
  readonly stats = { ran: 0, denied: 0, applied: 0 };
  failure?: string; // why the last publish of finish() failed. The copy is kept then
  chat?: string; // set by the adapter: the last chat with this copy that can be opened again
  kept?: Kept; // what finish() saved for the next session of this chat
  openRun = false; // set by the adapter when an agent run starts. The settle() after the run clears it, so it stays set when the user stops the run
  private lastReport: PublishReport = { applied: [], heldBack: [], rejected: [] };
  private lastDropped: Dropped[] = [];
  private refsAtStart: Record<string, string> = {};
  private state: "active" | "finished" = "active";
  private readonly halt = new AbortController(); // stops every running command, and no new one starts after it
  private readonly running = new Set<Promise<unknown>>(); // commands and file writes
  private publishing: Promise<unknown> = Promise.resolve();

  readonly paths: SessionPaths;
  readonly policy: Policy;
  private readonly decider: Decider;
  private readonly audit: AuditSink;
  private readonly publishState: PublishState;
  private readonly startedAt = Date.now();
  private readonly ownsWorkDir: boolean; // false when policy.copyDir places the copy (lab: /testbed)

  // Plain fields, no parameter properties: the core also runs under Node type stripping.
  private constructor(paths: SessionPaths, policy: Policy, decider: Decider, audit: AuditSink, publishState: PublishState, ownsWorkDir: boolean) {
    this.paths = paths;
    this.policy = policy;
    this.decider = decider;
    this.audit = audit;
    this.publishState = publishState;
    this.ownsWorkDir = ownsWorkDir;
  }

  static async start(opts: SessionOptions): Promise<Session> {
    const policy = checkPolicy({ ...DEFAULT_POLICY, ...opts.policy });
    const decider = deciderFor(policy.decider);
    const { conditionId } = policy;
    const sessionId = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const root = join(policy.sessionRoot || join(tmpdir(), "tbound"), sessionId);
    const realProject = realpathSync(opts.realProject);
    const full = policy.mode === "full";
    const paths: SessionPaths = {
      sessionId,
      realProject,
      metaDir: join(root, "meta"),
      // Check mode has no copy: commands run in the real project with the system's temp folder.
      // The folder has the project's name, because tools and models use it (npm init names the package after it). Without
      // what a program could take for an option, a hidden folder or a glob.
      workDir: full ? policy.copyDir || join(root, "work", basename(realProject).replace(/[^\w.-]+/g, "-").replace(/^\W+|\W+$/g, "") || "project") : realProject,
      tmpDir: full ? join(root, "tmp") : tmpdir(),
    };
    const { apiKeyEnv } = policy.classifier;
    if (usesClassifier(policy) && apiKeyEnv && !process.env[apiKeyEnv]) throw new Error(`the command checker needs a key in ${apiKeyEnv}`);
    const makeRoot = () => {
      mkdirSync(dirname(root), { recursive: true });
      mkdirSync(root, { mode: 0o700 }); // holds a copy of the project, so no other user of this machine may read it
    };
    const audit = openAudit(paths, policy);
    const announce = () => {
      writeFileSync(join(paths.metaDir, "policy.json"), JSON.stringify(policy, null, 2));
      writeFileSync(join(paths.metaDir, "pid"), `${process.pid} ${startOf(String(process.pid))}\n${realProject}`);
      // The hashes say which protection ran, so they leave out what differs per project: folders and variables.
      const { copyDir: _copyDir, sessionRoot: _sessionRoot, extraEnv: _extraEnv, logToStderr: _logToStderr, ...protection } = policy;
      audit({
        type: "session.started", conditionId, realProject, workDir: paths.workDir, mode: policy.mode, policyHash: sha256(JSON.stringify(protection)),
        ...(usesClassifier(policy) ? { promptHash: sha256(question({ cwd: "<project>", policy })) } : {}),
      });
    };
    if (!full) {
      makeRoot();
      mkdirSync(paths.metaDir, { recursive: true });
      announce();
      return new Session(paths, policy, decider, audit, { baseline: {} }, false);
    }
    // $HOME and the real project are in the sandbox's denyRead. A work/ or tmp/ below them would be masked,
    // and a session folder inside the project would copy itself.
    for (const p of [paths.workDir, paths.tmpDir]) {
      if (isInside(resolve(p), homedir())) throw new Error(`session folder ${p} is inside $HOME`);
      if (isInside(resolve(p), realProject)) throw new Error(`session folder ${p} is inside the project`);
    }
    // Commands could change the log or the real project there, past the gate.
    for (const folder of policy.extraAllowWrite) {
      const names = [resolve(folder), existsSync(folder) ? realpathSync(folder) : folder];
      const inside = [resolve(paths.metaDir), realProject].find((p) => names.some((f) => isInside(p, f)));
      if (inside) throw new Error(`extraAllowWrite ${folder} contains ${inside}`);
    }
    if (realProject === resolve(homedir())) throw new Error("run tbound in a project folder, not in $HOME");
    // A fixed copy folder (lab: /testbed) must not hold the project, and must start empty: the copy is
    // compared against the project file by file, so leftovers would look like the agent's changes.
    const ownsWorkDir = !policy.copyDir;
    if (!ownsWorkDir) {
      if (isInside(realProject, resolve(paths.workDir))) throw new Error(`copyDir ${paths.workDir} contains the project`);
      if (existsSync(paths.workDir) && readdirSync(paths.workDir).length > 0) throw new Error(`copyDir ${paths.workDir} must be empty`);
    }
    makeRoot();
    for (const dir of [paths.metaDir, paths.workDir, paths.tmpDir]) mkdirSync(dir, { recursive: true });
    announce();

    try {
      await initSandbox(paths, policy); // first, so an unsupported platform fails before the copy
      const copyStarted = Date.now();
      const baseline = await copyProject(paths, policy.neverPublish);
      audit({ type: "copy.finished", files: Object.keys(baseline).length, durationMs: Date.now() - copyStarted });
      writeFileSync(join(paths.metaDir, "baseline.json"), JSON.stringify(baseline));
      const session = new Session(paths, policy, decider, audit, { baseline }, ownsWorkDir);
      session.refsAtStart = await gitRefs(paths.workDir);
      return session;
    } catch (err) {
      audit({ type: "session.aborted", reason: err instanceof Error ? err.message : String(err) });
      await resetSandbox();
      if (ownsWorkDir) await rm(join(root, "work"), { recursive: true, force: true });
      throw err;
    }
  }

  async check(command: string, signal?: AbortSignal): Promise<Decision> {
    if (this.state !== "active" || this.halt.signal.aborted) throw new Error("tbound session is finished");
    const { workDir: cwd, tmpDir } = this.paths;
    const decision = await this.decider.decide(command, { cwd, tmpDir, policy: this.policy, signal });
    // Not logged: a check that the end of the session cut off says nothing about the command or the provider.
    if (this.halt.signal.aborted) throw new Error("tbound session is finished");
    this.audit({ type: "command.decided", command, decision });
    this.stats[decision.allow ? "ran" : "denied"]++;
    return decision;
  }

  async exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    if (this.policy.mode !== "full") throw new Error("exec needs full mode"); // never run a command without its sandbox
    // Pi runs tool calls one at a time (to be confirmed in the first spike), so there is no queue here.
    return this.track(() => this.checkAndRun(command, opts)); // from the check on: a command that is still being checked would start during the last publish
  }

  // Everything that changes the copy goes through here, so the end of the session can wait for it.
  async track<T>(work: () => Promise<T>): Promise<T> {
    if (this.state !== "active" || this.halt.signal.aborted) throw new Error("tbound session is finished");
    const run = work();
    this.running.add(run);
    try {
      return await run;
    } finally {
      this.running.delete(run);
    }
  }

  private async checkAndRun(command: string, opts: ExecOptions): Promise<ExecResult> {
    const signal = opts.signal ? AbortSignal.any([opts.signal, this.halt.signal]) : this.halt.signal;
    const decision = await this.check(command, signal);
    if (!decision.allow) return { denied: true, decision };
    const out = await runSandboxed(command, this.paths, this.policy, { ...opts, signal }); // fail closed: never runs unsandboxed
    this.audit({ type: "command.executed", command, ...out });
    return { denied: false, decision, ...out };
  }

  // For the end of the session: nothing changes the copy after this. The limit is for a program that survives the kill
  // (macOS, where the sandbox has no own process space): quitting Pi must not hang on it.
  private async stopCommands(): Promise<void> {
    this.halt.abort();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.allSettled(this.running), new Promise((r) => { timer = setTimeout(r, STOP_LIMIT_MS); })]);
    clearTimeout(timer);
  }

  // For file tools. Accepts a path in the real project or in the copy. Throws for anything else.
  toWork(path: string): string {
    let abs = resolve(path);
    if (isInside(abs, this.paths.realProject)) abs = join(this.paths.workDir, relative(this.paths.realProject, abs));
    if (!isInside(abs, this.paths.workDir)) throw new Error(`tbound: ${path} is outside the project`);
    // A symlink inside the copy must not lead out of it. Check the nearest existing ancestor.
    const exists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
    let probe = abs;
    while (!exists(probe)) probe = dirname(probe);
    let real: string;
    try { real = realpathSync(probe); } catch { throw new Error(`tbound: broken symlink at ${probe}`); }
    if (!isInside(real, realpathSync(this.paths.workDir))) throw new Error(`tbound: ${path} leads outside the project`);
    return abs;
  }

  // Pi can quit while the publish after a run still works. Two at once would delete each other's review folder.
  settle(): Promise<PublishReport> {
    const run = this.publishing.then(() => this.publishOnce());
    this.publishing = run.catch(() => {});
    return run;
  }

  private async publishOnce(): Promise<PublishReport> {
    if (this.policy.mode !== "full" || this.state !== "active") return this.lastReport; // no copy, or aborted in the meantime
    const started = Date.now();
    this.openRun = false;
    this.lastReport = await publish(this.paths, this.policy, this.publishState, this.audit);
    this.stats.applied += this.lastReport.applied.length;
    this.audit({ type: "publish.finished", durationMs: Date.now() - started });
    const files = [...this.lastReport.rejected, ...(await newEmptyFolders(this.paths, this.policy.neverPublish))];
    this.lastDropped = [...files.map((name) => ({ kind: "file" as const, name, version: "" })), ...(await this.gitChanges())];
    return this.lastReport;
  }

  // What changed in the copy since the last settle(), without what that one already held back or dropped.
  async unpublished(): Promise<string[]> {
    await this.publishing;
    const known = new Set([...this.lastReport.heldBack.map((h) => h.path), ...this.lastReport.rejected]);
    return (await changesOf(this.paths, this.policy, this.publishState)).map((c) => c.path).filter((p) => !known.has(p));
  }

  // For the user's eyes only, so a .git that cannot be read must not stop the publish that just worked.
  private async gitChanges(): Promise<Dropped[]> {
    try {
      const now = await gitRefs(this.paths.workDir), was = this.refsAtStart;
      return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((ref) => was[ref] !== now[ref]).sort()
        .map((ref) => ({ kind: "git" as const, name: ref.replace(/^refs\/(heads\/)?/, ""), version: now[ref] ?? "" }));
    } catch {
      return [{ kind: "git", name: "unknown, .git could not be read", version: "" }];
    }
  }

  get report(): PublishReport { return this.lastReport; }
  get dropped(): Dropped[] { return this.lastDropped; } // all of them, recomputed by every settle()

  // The one human decision: a person applies a held-back change after review.
  async applyHeldBack(item: HeldBack): Promise<void> {
    await applyPath(this.paths, this.publishState, item.path, this.audit);
    this.stats.applied++;
    this.dropHeldBack(item);
  }

  // The other human decision: reject a held-back change. The copy gets the real file back.
  async discardHeldBack(item: HeldBack): Promise<void> {
    await discardPath(this.paths, this.publishState, item.path, this.audit);
    this.dropHeldBack(item);
  }

  diffHeldBack(item: HeldBack): Promise<string> {
    return diffPath(this.paths, item.path);
  }

  changedByUser(item: HeldBack): Promise<boolean> {
    return changedByUser(this.paths, this.publishState, item.path);
  }

  // Files whose change a person rejected. The adapter keeps the list with the chat and gives it to the next session.
  get discarded(): string[] { return [...(this.publishState.discarded ?? [])]; }
  rememberDiscarded(paths: string[]): void { this.publishState.discarded = new Set([...this.discarded, ...paths]); }

  async restore(kept: Kept): Promise<{ heldBack: string[]; open: string[]; left: string[] }> {
    await this.publishing;
    const done = await restoreKept(this.paths, this.publishState, kept);
    if (!done) return { heldBack: [], open: [], left: [] };
    const { restored, left } = done;
    const paths = (held: boolean) => restored.filter((c) => !!c.rule === held).map((c) => c.path);
    this.audit({ type: "changes.restored", dir: kept.dir, paths: restored.map((c) => c.path) });
    this.lastReport = { ...this.lastReport, heldBack: [...this.lastReport.heldBack, ...restored.flatMap(({ path, rule }) => (rule ? [{ path, rule }] : []))] };
    if (paths(false).length) this.openRun = true; // still not published: quitting once more must not do it
    await writeReview(this.paths, this.lastReport.heldBack, this.lastReport.rejected).catch(() => {}); // only copies for the user. The next publish writes them again
    return { heldBack: paths(true), open: paths(false), left };
  }

  private dropHeldBack(item: HeldBack): void {
    this.lastReport = { ...this.lastReport, heldBack: this.lastReport.heldBack.filter((h) => h.path !== item.path) };
  }

  // Something ungoverned was found. Nothing is published; the copy and the log stay for a person to look at.
  async abort(reason: string, visibleTools?: string[]): Promise<void> {
    if (this.state === "finished") return;
    this.state = "finished";
    this.audit({ type: "session.aborted", reason, visibleTools });
    await this.stopCommands();
    await this.publishing;
    if (this.policy.mode === "full") await resetSandbox();
  }

  // `keep`: the user quits Pi and may come back to this chat. Then a run that was stopped is not published, and it is saved
  // together with what is held back.
  async finish(keep?: KeepFor): Promise<PublishReport> {
    if (this.state === "finished") return this.lastReport;
    try {
      await this.stopCommands();
      if (keep && this.openRun) await this.publishing;
      else await this.settle();
      const report = this.lastReport;
      if (keep && this.policy.mode === "full") {
        this.kept = await saveKept(this.paths, await changesOf(this.paths, this.policy, this.publishState), report.heldBack, keep);
        if (this.kept) this.audit({ type: "changes.kept", dir: this.kept.dir, paths: this.kept.changes.map((c) => c.path) });
      }
      this.audit({ type: "session.finished", applied: this.stats.applied, heldBack: report.heldBack.length, rejected: report.rejected.length, durationMs: Date.now() - this.startedAt });
      return report;
    } catch (err) {
      this.failure = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.state = "finished";
      // Only full mode made these folders. In check mode they are the real project and the system's temp folder.
      if (this.policy.mode === "full") {
        await resetSandbox();
        // meta/ stays: audit log and review/ (with a copy of every held-back file).
        await rm(this.paths.tmpDir, { recursive: true, force: true });
        if (this.ownsWorkDir && !this.failure) await rm(dirname(this.paths.workDir), { recursive: true, force: true });
      }
    }
  }
}
