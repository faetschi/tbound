// What the user sees inside Pi: one footer line that always shows tbound's state, a card in the chat
// for each event worth noticing, and the /tbound command.
// Display only: it reads the governor's state and makes no decisions. Without a UI (print and JSON
// modes) the footer and dialogs are skipped.
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Kept, listKept } from "../core/kept.ts";
import { leftovers, type Session } from "../core/session.ts";
import type { Dropped, KeepFor } from "../core/types.ts";
import { type Card, count, type Facts, heldBackCard, publishedCard, renderCard, reviewedCard, shortReason, type View, visible } from "./cards.ts";
import { type Governor, keptFolder } from "./governor.ts";
import { reviewHeldBack } from "./review.ts";
import { editSettings } from "./settings.ts";

const SUBCOMMANDS = [
  { value: "on", label: "on", description: "govern this session: sandboxed copy, rules, publish gate" },
  { value: "off", label: "off", description: "publish allowed changes and go back to plain Pi" },
  { value: "review", label: "review", description: "look at held-back changes; apply or discard each" },
  { value: "config", label: "config", description: "change tbound settings from a menu" },
];

// The last card that recorded this, on any branch of the chat.
const lastCard = <K extends "on" | "copy" | "discarded">(ctx: ExtensionContext, key: K): Card[K] =>
  ctx.sessionManager.getEntries().flatMap((e) => (e.type === "custom" && e.customType === "tbound-card" ? [(e.data as Card)[key]] : [])).findLast((v) => v !== undefined);
export const wasOn = (ctx: ExtensionContext): boolean => lastCard(ctx, "on") ?? false; // did the user leave tbound on in this session?
export const lastCopy = (ctx: ExtensionContext): string | undefined => lastCard(ctx, "copy");

// What the model of this chat has not been told yet, as a message for the next prompt. Read from the chat itself, so it
// also survives /reload and quitting Pi. A message on another branch of the chat does not count: this model never saw it.
// copy: where the model works now. News about any other copy is out of date.
const TOLD = "tbound-told";
export function untold(ctx: ExtensionContext, copy: string | undefined) {
  const told = new Set(ctx.sessionManager.getBranch().flatMap((e) => (e.type === "custom_message" && e.customType === TOLD ? (e.details as { cards: string[] }).cards : [])));
  const news = ctx.sessionManager.getEntries().flatMap((e) => {
    const c = e.type === "custom" && e.customType === "tbound-card" ? (e.data as Card) : undefined;
    return c?.tell && !told.has(e.id) && (!c.copy || c.copy === copy) ? [{ id: e.id, tell: c.tell }] : [];
  });
  return news.length ? { customType: TOLD, content: news.map((n) => n.tell).join("\n\n"), display: false, details: { cards: news.map((n) => n.id) } } : undefined;
}

// A subfolder of a repository, or a linked worktree, whose .git is a file that points elsewhere.
function gitOutside(project: string): boolean {
  if (existsSync(join(project, ".git"))) return statSync(join(project, ".git")).isFile();
  return dirname(project) !== project && (existsSync(join(dirname(project), ".git")) || gitOutside(dirname(project)));
}

const MAX_NAMES = 5;
const some = (list: string[]) => list.slice(0, MAX_NAMES).map(visible).join(", ") + (list.length > MAX_NAMES ? ` and ${list.length - MAX_NAMES} more` : "");
const names = (list: Dropped[]) => some(list.map((d) => d.name));

// One line per reason, none when nothing was dropped.
export function droppedLines(dropped: Dropped[]): string[] {
  const files = dropped.filter((d) => d.kind === "file"), git = dropped.filter((d) => d.kind === "git");
  return [
    ...(files.length ? [`dropped, not in your project: ${names(files)}. tbound never publishes symlinks, special files, files it cannot read, empty folders, or folders that only work where they were made (node_modules, .venv, venv).`] : []),
    ...(git.length ? [`dropped git changes: ${names(git)}. Commits, branches and tags made by the agent never reach your project. Commit the published files yourself.`] : []),
  ];
}

export function setupUi(pi: ExtensionAPI, governor: Governor) {
  const show = (c: Card) => pi.appendEntry<Card>("tbound-card", c);
  const card = (text: string, view?: View, facts: Facts = {}) => show({ text, view, ...facts });

  pi.registerEntryRenderer<Card>("tbound-card", (entry, { expanded }, theme) => renderCard(entry.data, expanded, theme));

  function refresh(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    const st = governor.state, t = ctx.ui.theme;
    if (st.kind === "off") return void ctx.ui.setStatus("tbound", t.fg("dim", "⛉ tbound off · /tbound on to govern"));
    if (st.kind === "starting") return void ctx.ui.setStatus("tbound", t.fg("dim", "⛉ tbound: preparing copy…"));
    if (st.kind === "failed") return void ctx.ui.setStatus("tbound", t.fg("error", "⛉ tbound FAILED · tools blocked · /tbound off"));
    if (st.kind === "stopping") return void ctx.ui.setStatus("tbound", t.fg("dim", "⛉ tbound: turning off…"));
    const s = st.session, held = s.report.heldBack.length;
    const counts = [`${s.stats.ran} ran`, ...(s.stats.denied ? [`${s.stats.denied} denied`] : [])].join(" · ");
    if (s.policy.mode === "check") return void ctx.ui.setStatus("tbound", t.fg("warning", `⛉ tbound ● check only, no sandbox · ${counts}`));
    ctx.ui.setStatus("tbound", t.fg("success", "⛉ tbound ● on") + t.fg("dim", ` · ${counts}${s.stats.applied ? ` · ${s.stats.applied} published` : ""}`)
      + (held ? t.fg("warning", ` · ${held} held back → /tbound review`) : ""));
  }

  function failedCard(ctx: ExtensionContext, reason: string): void {
    card(`could not start: ${reason}. Tools are blocked until you fix it or run /tbound off.`,
      { tone: "stop", title: "Could not start, so the agent's tools are blocked", lines: [visible(reason), "Fix it and run /tbound off, then /tbound on. Or only /tbound off for plain Pi."] }, { on: true });
    if (ctx.hasUI) ctx.ui.notify(`tbound could not start: ${reason}`, "error");
  }

  // Pi writes a chat to disk only after the first answer, so after /new there may be none to open again.
  const savedChat = (ctx: ExtensionContext): string | undefined => {
    const file = ctx.sessionManager.getSessionFile();
    return file && existsSync(file) ? ctx.sessionManager.getSessionId() : undefined;
  };
  // Before the user goes to another chat with this copy.
  function leave(ctx: ExtensionContext): void {
    if (governor.state.kind === "on") governor.state.session.chat = savedChat(ctx) ?? governor.state.session.chat;
  }

  // This chat now works in another copy than the one its messages talk about.
  function movedTell(s: Session, before: string | undefined, back: string[]): string | undefined {
    if (!before || before === s.paths.workDir) return undefined;
    return [`You now work in a new copy of the user's project: ${s.paths.workDir}. Earlier copies are gone, also ${before}.`,
      ...(back.length ? [`Changes of yours that were not in the project yet are in the new copy too: ${back.map(visible).join(", ")}.`] : []),
      "Other files are as they are in the user's project now, so they can differ from what you remember. Read a file again before you change it."].join(" ");
  }

  // Puts back what waited when the user quit this chat. Returns the names, and what the user has to know.
  async function comeBack(ctx: ExtensionContext, s: Session): Promise<{ back: string[]; cards: (() => void)[] }> {
    const back: string[] = [], cards: (() => void)[] = [];
    s.rememberDiscarded(lastCard(ctx, "discarded") ?? []);
    for (const kept of listKept(keptFolder(), s.paths.realProject).filter((k) => k.chat === ctx.sessionManager.getSessionId())) {
      const { heldBack, open, left } = await s.restore(kept).catch(() => ({ heldBack: [], open: [], left: kept.changes.map((c) => c.path) }));
      back.push(...heldBack, ...open);
      if (heldBack.length) cards.push(() => card(`still held back from before you quit Pi: ${heldBack.map(visible).join(", ")}. See /tbound review`,
        { tone: "wait", title: `Still held back from before you quit Pi: ${count(heldBack.length, "file")}`, items: heldBack.map(visible), lines: ["/tbound review shows each change and lets you apply or discard it"] }));
      if (open.length) cards.push(() => card(`back in the copy, from the run you stopped: ${open.map(visible).join(", ")}. They are published after the next finished run, or by /tbound off.`,
        { tone: "wait", title: `From the run you stopped, not in your project yet: ${count(open.length, "file")}`, items: open.map(visible), lines: ["They are published after the next finished run, or by /tbound off"] }));
      if (left.length) cards.push(() => card(`could not put back: ${left.map(visible).join(", ")}. Copies: ${kept.dir}`,
        { tone: "stop", title: `Could not put back: ${count(left.length, "file")}`, items: left.map(visible), lines: [`Copies: ${visible(kept.dir)}`] }));
    }
    return { back, cards };
  }
  const waitingElsewhere = (k: Kept) =>
    `Not in your project, ${k.chat ? "from another chat" : "and no chat can bring them back"}: ${some(k.changes.map((c) => c.path))}.${k.chat ? " Open that chat again to decide on them." : ""} Copies, delete them when you do not need them: ${visible(k.dir)}`;

  async function turnOn(ctx: ExtensionContext, start = governor.start): Promise<void> {
    const before = lastCopy(ctx);
    const starting = start();
    refresh(ctx);
    const st = await starting;
    if (st.kind === "starting") return; // the next session took this start over, and ctx no longer works
    if (st.kind === "on" && st.session.policy.mode === "check") {
      card(`on, check only. bash commands are checked, then run directly in ${st.session.paths.realProject}. There is no sandbox and no review.`,
        { tone: "wait", title: "On, check only: no sandbox and no review", lines: [`Allowed bash commands run directly in ${visible(st.session.paths.realProject)}`] }, { on: true });
    } else if (st.kind === "on") {
      const elsewhere = listKept(keptFolder(), st.session.paths.realProject).filter((k) => k.chat !== ctx.sessionManager.getSessionId());
      const { back, cards } = await comeBack(ctx, st.session);
      const when = st.session.policy.publish === "end" ? "when tbound turns off" : "after each run"; // the message must not promise more than the settings do
      card(`on. Commands run in a sandboxed copy of ${st.session.paths.realProject}. Allowed changes reach your project ${when}; risky ones are held back.`,
        { tone: "good", title: "On: the agent works in a sandboxed copy", lines: [`Your project: ${visible(st.session.paths.realProject)}`, `Allowed changes reach it ${when}. Risky ones wait for your review.`,
          ...(gitOutside(st.session.paths.realProject) ? ["Git will not work for the agent: the repository's .git folder is outside this folder. Start Pi in the main folder of the repository."] : []),
          ...elsewhere.map(waitingElsewhere),
          ...leftovers(st.session.policy.sessionRoot, st.session.paths.realProject).map((dir) => `Left from an earlier Pi, may hold unpublished changes. Delete it when you do not need it: ${visible(dir)}`)] },
        { on: true, copy: st.session.paths.workDir, discarded: st.session.discarded, tell: movedTell(st.session, before, back) });
      for (const showCard of cards) showCard();
    } else if (st.kind === "failed") failedCard(ctx, st.reason);
    refresh(ctx);
  }

  // Publish what the gate allows, with a card for everything that is new since the last time.
  async function publish(ctx: ExtensionContext, s: Session): Promise<void> {
    const seen = new Set(s.report.heldBack.map((h) => h.path));
    const shown = new Set(s.dropped.map((d) => JSON.stringify(d)));
    try {
      const report = await s.settle();
      if (report.applied.length) show(publishedCard(report.applied, (p) => !existsSync(join(s.paths.realProject, p)), report.heldBack.length > 0));
      const fresh = report.heldBack.filter((h) => !seen.has(h.path));
      if (fresh.length) show(heldBackCard(fresh));
      for (const line of droppedLines(s.dropped.filter((d) => !shown.has(JSON.stringify(d))))) card(line, { tone: "wait", title: line });
    } catch (err) {
      const why = visible(err instanceof Error ? err.message : String(err));
      card(`publish failed: ${why}`, { tone: "stop", title: `Publish failed: ${why}` });
    }
    refresh(ctx);
  }

  // One review from start to end, with one card that says what the person decided.
  async function review(ctx: ExtensionContext, s: Session): Promise<void> {
    const { applied, discarded } = await reviewHeldBack(ctx, s, () => refresh(ctx));
    if (applied.length || discarded.length) show({ ...reviewedCard(applied, discarded, (p) => !existsSync(join(s.paths.realProject, p))), discarded: s.discarded });
    refresh(ctx);
  }

  // Turning off deletes the copy, and with it the chance to apply a held-back change from Pi. So ask first.
  // Publishing first also shows what "publish only when tbound turns off" would hold back.
  async function mayTurnOff(ctx: ExtensionContext): Promise<boolean> {
    const st = governor.state;
    if (!ctx.hasUI || st.kind !== "on") return true;
    await publish(ctx, st.session);
    const REVIEW = "Review them now", OFF = "Turn off without them", STAY = "Stay on";
    for (;;) {
      const held = st.session.report.heldBack.length;
      if (!held) return true;
      const pick = await ctx.ui.select(`${count(held, "change")} still held back. After turning off, you can no longer apply them from Pi. Allowed changes are already in your project.`,
        ctx.mode === "tui" ? [REVIEW, OFF, STAY] : [OFF, STAY]); // the review needs Pi's own screen
      if (pick !== REVIEW) return pick === OFF;
      await review(ctx, st.session);
    }
  }

  // After /new, /resume, /fork or /reload.
  async function stillOn(ctx: ExtensionContext): Promise<void> {
    const st = governor.state;
    if (st.kind === "starting") return turnOn(ctx, governor.finishStart);
    if (st.kind === "stopping") {
      refresh(ctx);
      await governor.finishStop();
      offCard(st.session, false); // the user's "off" belongs into this chat too, or Pi would turn tbound on again
      return refresh(ctx);
    }
    if (st.kind === "failed" && !wasOn(ctx)) failedCard(ctx, st.reason);
    if (st.kind === "on" && st.session.policy.mode === "check") {
      if (!wasOn(ctx)) card("still on.", { tone: "good", title: "Still on, check only" }, { on: true });
    } else if (st.kind === "on") {
      const before = lastCopy(ctx), copy = st.session.paths.workDir, { back, cards } = await comeBack(ctx, st.session);
      if (!wasOn(ctx) || before !== copy) card("still on.", { tone: "good", title: "Still on: the same copy, held-back changes are kept" }, { on: true, copy, discarded: st.session.discarded, tell: movedTell(st.session, before, back) });
      for (const showCard of cards) showCard();
    }
    refresh(ctx);
  }

  // `on` is recorded only when the user turned tbound off. Quitting Pi leaves the last choice as it was.
  function offCard(s: Session, on?: boolean): void {
    if (s.failure) {
      const why = visible(s.failure);
      return card(`off, but the last publish failed: ${why}. Changes may be missing in your project. The copy is kept: ${s.paths.workDir}`,
        { tone: "stop", title: "Off, but the last publish failed", lines: [why, "Changes may be missing in your project.", `The copy is kept: ${visible(s.paths.workDir)}`] }, { on });
    }
    const held = s.report.heldBack.length, dropped = droppedLines(s.dropped);
    card(`off. ${s.stats.applied} changes applied, ${held} held back. Log and held-back files: ${s.paths.metaDir}${dropped.map((l) => `\n${l}`).join("")}`, {
      tone: held ? "wait" : "good", title: `Off, plain Pi again · ${count(s.stats.applied, "change")} published${held ? `, ${held} not applied` : ""}`,
      items: s.report.heldBack.map((h) => `not applied: ${visible(h.path)}`), lines: [...dropped, `${held ? "Log and copies of these files" : "Log"}: ${s.paths.metaDir}`],
    }, { on, ...(s.policy.mode === "full" ? { discarded: s.discarded } : {}) }); // check mode has no review, and must not empty the list
  }

  async function turnOff(ctx: ExtensionContext, on?: boolean, quit?: { keep?: KeepFor }): Promise<void> {
    const before = governor.state;
    await governor.stop(quit);
    if (!quit && governor.state.kind === "stopping") return; // the next session took over, and ctx no longer works
    if (before.kind === "on") offCard(before.session, on);
    else if (before.kind !== "off") card("off.", { tone: "good", title: "Off, plain Pi again" }, { on });
    refresh(ctx);
  }

  // Pi's screen is gone after quitting, and the last card with it. So say in the terminal what is not in the project.
  async function quit(ctx: ExtensionContext): Promise<void> {
    const st = governor.state;
    if (st.kind !== "on" && st.kind !== "stopping") return;
    const s = st.session, atScreen = ctx.mode === "tui"; // a lab run that hits its time limit is still published, and nobody comes back to it
    const chat = savedChat(ctx) ?? s.chat;
    if (st.kind === "stopping") await st.done; // Pi would end in the middle of the last publish
    else await turnOff(ctx, undefined, { keep: atScreen ? { folder: keptFolder(), chat: chat ?? "" } : undefined });
    const held = s.report.heldBack, stopped = s.kept?.changes.filter((c) => !c.rule).map((c) => c.path) ?? [];
    const lines = [
      ...(stopped.length ? [`tbound: not in your project, from the run you stopped: ${stopped.map(visible).join(", ")}`] : []),
      ...(s.failure ? [`tbound: the last publish failed: ${visible(s.failure)}. Changes may be missing in your project.`, `The copy is kept: ${s.paths.workDir}`] : []),
      ...(held.length ? [`tbound: ${count(held.length, "held-back change")} not applied: ${held.map((h) => visible(h.path)).join(", ")}`] : []),
      ...(s.kept && chat ? ["They come back when you open this chat again (option -c)."] : []),
      ...(s.kept ? [`Copies: ${s.kept.dir}`] : held.length ? [`Copies: ${s.paths.metaDir}/review`] : []),
    ];
    if (atScreen && lines.length) process.once("exit", () => process.stderr.write(`${lines.join("\n")}\n`));
  }

  pi.registerCommand("tbound", {
    description: "tbound governance: on, off, review, config (no argument: status)",
    // Nothing for a finished word: Enter would only accept the suggestion instead of running the command.
    getArgumentCompletions: (prefix) => SUBCOMMANDS.filter((c) => c.value.startsWith(prefix.trim()) && c.value !== prefix.trim()),
    handler: async (args, ctx) => {
      const sub = args.trim();
      const { kind } = governor.state;
      if (kind === "stopping") return void ctx.ui.notify("tbound is still turning off", "info");
      if ((sub === "on" || sub === "off") && kind === sub) return void ctx.ui.notify(`tbound is already ${sub}`, "info");
      if (sub === "on") return turnOn(ctx);
      if (sub === "off") {
        if (!ctx.isIdle()) ctx.abort(); // like Esc: a run that goes on would change the copy while it is published
        if (await mayTurnOff(ctx)) await turnOff(ctx, false);
        return;
      }
      if (sub && !SUBCOMMANDS.some((c) => c.value === sub)) return void ctx.ui.notify(`tbound has no "${visible(sub)}". Use /tbound ${SUBCOMMANDS.map((c) => c.value).join(", ")}, or only /tbound for the status.`, "warning");
      if (sub === "config") {
        try {
          return await editSettings(ctx, { read: governor.readPolicy, files: governor.files(), isOn: governor.state.kind === "on" });
        } catch (err) {
          return void ctx.ui.notify(`tbound settings are invalid: ${err instanceof Error ? err.message : err}. Fix ${governor.files().join(" or ")}`, "error");
        }
      }
      const st = governor.state;
      if (st.kind !== "on") {
        const msg = st.kind === "failed" ? `tbound failed: ${st.reason}` : `tbound is ${st.kind}. /tbound on to govern this session.`;
        return void ctx.ui.notify(msg, st.kind === "failed" ? "error" : "info");
      }
      const s = st.session, held = s.report.heldBack;
      if (sub !== "review") {
        const lines = [`tbound is on · ${s.stats.ran} ran · ${s.stats.denied} denied · ${s.stats.applied} published · ${held.length} held back`];
        for (const h of held) lines.push(`  held back: ${visible(h.path)} · ${visible(shortReason(h.rule))}`);
        for (const l of droppedLines(s.dropped)) lines.push(`  ${l}`);
        const open = s.openRun ? await s.unpublished() : [];
        if (open.length) lines.push(`  not in your project yet, published after the next finished run: ${some(open)}`);
        lines.push(s.policy.mode === "check" ? "check only: commands run in your project" : `copy: ${s.paths.workDir}`, `log and review: ${s.paths.metaDir}`);
        return void ctx.ui.notify(lines.join("\n"), "info");
      }
      if (!held.length) return void ctx.ui.notify(s.policy.publish === "end" ? "nothing is held back yet: changes are checked when tbound turns off" : "nothing is held back", "info");
      if (ctx.mode !== "tui") return void ctx.ui.notify(`the review needs Pi's terminal screen. Held-back files: ${s.paths.metaDir}/review`, "warning");
      await review(ctx, s);
    },
  });

  return { refresh, show, card, leave, publish, quit, stillOn, turnOn };
}
