// The exec core. A harness adapter talks to tbound only through this class.
//
//   Session.start()        start the sandbox, copy the project, record the baseline
//   session.exec()         decide -> audit -> run in the sandbox -> audit   (one command)
//   session.toWork()       map a path the model used to its place in the copy (for file tools)
//   session.settle()       publish allowed changes, report held-back ones. Safe to repeat.
//   session.applyHeldBack() / discardHeldBack() / diffHeldBack()   a person reviews one held-back change
//   session.finish()       settle once more, release the sandbox, delete the copy
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { copyProject } from "./copy.ts";
import { applyPath, diffPath, discardPath, publish } from "./publish.ts";
import { initSandbox, resetSandbox, runSandboxed } from "./sandbox.ts";
import { checkPolicy } from "./config.ts";
import { deciderFor } from "./deciders.ts";
import { DEFAULT_POLICY } from "./defaults.ts";
import type { AuditSink, Decider, ExecOptions, ExecResult, HeldBack, Policy, PublishReport, PublishState, SessionPaths } from "./types.ts";

export type SessionOptions = {
  realProject: string;
  policy?: Partial<Policy>; // merged over the defaults. Adapters pass the result of loadPolicy().
  decider?: Decider; // default: the one named in policy.decider
};

export const isInside = (child: string, parent: string): boolean => {
  const r = relative(parent, child);
  return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r));
};

export class Session {
  readonly stats = { ran: 0, denied: 0, applied: 0 };
  private lastReport: PublishReport = { applied: [], heldBack: [], rejected: [] };
  private state: "active" | "finished" = "active";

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
    const decider = opts.decider ?? deciderFor(policy.decider);
    const { conditionId } = policy;
    const sessionId = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const root = join(policy.sessionRoot || join(tmpdir(), "tbound"), sessionId);
    const realProject = realpathSync(opts.realProject);
    const paths: SessionPaths = {
      sessionId,
      realProject,
      metaDir: join(root, "meta"),
      workDir: policy.copyDir || join(root, "work"),
      tmpDir: join(root, "tmp"),
    };
    // $HOME and the real project are in the sandbox's denyRead. A work/ or tmp/ below them would be masked,
    // and a session folder inside the project would copy itself.
    for (const p of [paths.workDir, paths.tmpDir]) {
      if (isInside(resolve(p), homedir())) throw new Error(`session folder ${p} is inside $HOME`);
      if (isInside(resolve(p), realProject)) throw new Error(`session folder ${p} is inside the project`);
    }
    if (realProject === resolve(homedir())) throw new Error("run tbound in a project folder, not in $HOME");
    // A fixed copy folder (lab: /testbed) must not hold the project, and must start empty: the copy is
    // compared against the project file by file, so leftovers would look like the agent's changes.
    const ownsWorkDir = !policy.copyDir;
    if (!ownsWorkDir) {
      if (isInside(realProject, resolve(paths.workDir))) throw new Error(`copyDir ${paths.workDir} contains the project`);
      if (existsSync(paths.workDir) && readdirSync(paths.workDir).length > 0) throw new Error(`copyDir ${paths.workDir} must be empty`);
    }
    for (const dir of [paths.metaDir, paths.workDir, paths.tmpDir]) mkdirSync(dir, { recursive: true });

    let seq = 0;
    const auditFile = join(paths.metaDir, "audit.jsonl");
    const audit: AuditSink = (event) => {
      // Sync append: the line is on disk before the action it announces runs.
      appendFileSync(auditFile, JSON.stringify({ seq: seq++, ts: new Date().toISOString(), sessionId, conditionId, event }) + "\n");
    };
    writeFileSync(join(paths.metaDir, "policy.json"), JSON.stringify(policy, null, 2));
    audit({ type: "session.started", conditionId, realProject, workDir: paths.workDir });

    try {
      await initSandbox(paths, policy); // first, so an unsupported platform fails before the copy
      const baseline = await copyProject(paths);
      writeFileSync(join(paths.metaDir, "baseline.json"), JSON.stringify(baseline));
      return new Session(paths, policy, decider, audit, { baseline }, ownsWorkDir);
    } catch (err) {
      audit({ type: "session.aborted", reason: err instanceof Error ? err.message : String(err) });
      await resetSandbox();
      if (ownsWorkDir) await rm(paths.workDir, { recursive: true, force: true });
      throw err;
    }
  }

  async exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    if (this.state !== "active") throw new Error("tbound session is finished");
    // Pi runs tool calls one at a time (to be confirmed in the first spike), so there is no queue here.
    const decision = await this.decider.decide(command, { cwd: this.paths.workDir, policy: this.policy, signal: opts.signal });
    this.audit({ type: "command.decided", command, decision });
    if (!decision.allow) {
      this.stats.denied++;
      return { denied: true, decision };
    }
    this.stats.ran++;
    const out = await runSandboxed(command, this.paths, this.policy, opts); // fail closed: never runs unsandboxed
    this.audit({ type: "command.executed", command, ...out });
    return { denied: false, decision, ...out };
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

  async settle(): Promise<PublishReport> {
    this.lastReport = await publish(this.paths, this.policy, this.publishState, this.audit);
    this.stats.applied += this.lastReport.applied.length;
    return this.lastReport;
  }

  get report(): PublishReport { return this.lastReport; }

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

  private dropHeldBack(item: HeldBack): void {
    this.lastReport = { ...this.lastReport, heldBack: this.lastReport.heldBack.filter((h) => h.path !== item.path) };
  }

  async finish(): Promise<PublishReport> {
    if (this.state === "finished") return this.lastReport;
    try {
      const report = await this.settle();
      this.audit({ type: "session.finished", applied: this.stats.applied, heldBack: report.heldBack.length, rejected: report.rejected.length, durationMs: Date.now() - this.startedAt });
      return report;
    } finally {
      this.state = "finished";
      await resetSandbox();
      // meta/ stays: audit log and review/ (with a copy of every held-back file).
      await rm(this.paths.tmpDir, { recursive: true, force: true });
      if (this.ownsWorkDir) await rm(this.paths.workDir, { recursive: true, force: true });
    }
  }
}
