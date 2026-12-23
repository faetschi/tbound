// /tbound config: change the common settings from inside Pi. One row per setting; a new setting is a new row.
// Changes go to ~/.pi/agent/tbound.json (checked before writing); its path is shown for hand or scripted edits.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { settingSource, writeSetting } from "../core/config.ts";
import type { Policy } from "../core/types.ts";

type Row = {
  key: keyof Policy;
  label: string;
  show: (p: Policy) => string;
  edit: (ctx: ExtensionContext, p: Policy) => Promise<Policy[keyof Policy] | undefined>;
};

const onOff = (v: boolean) => (v ? "on" : "off");
const toggle = (key: "autoStart" | "setAsideNewExecutable") => async (_ctx: ExtensionContext, p: Policy) => !p[key];
const list = (v: string[]) => (v.length ? v.join(", ") : "none");

// Ask for a comma-separated list; empty input means an empty list, cancel means no change.
const askList = async (ctx: ExtensionContext, title: string, current: string[]) => {
  const text = await ctx.ui.input(`${title} (comma-separated, now: ${list(current)})`, current.join(", "));
  return text === undefined ? undefined : text.split(",").map((s) => s.trim()).filter(Boolean);
};

// Pick one of a few labelled values.
const choose = async <V extends string>(ctx: ExtensionContext, title: string, options: Record<V, string>) => {
  const picked = await ctx.ui.select(title, Object.values(options));
  return (Object.keys(options) as V[]).find((k) => options[k] === picked);
};

const PUBLISH = { "each-run": "after every agent run", end: "only when tbound turns off" } as const;
const MODE = { full: "sandboxed copy and publish gate", check: "only check bash commands (no sandbox, no copy)" } as const;
const DECIDER = {
  rules: "text rules", classifier: "a small AI model (needs an OpenRouter key)", composite: "text rules, then the AI model", "allow-all": "nothing",
} as const;

export const ROWS: Row[] = [
  { key: "autoStart", label: "Turn on when Pi starts", show: (p) => onOff(p.autoStart), edit: toggle("autoStart") },
  { key: "publish", label: "Publish changes", show: (p) => PUBLISH[p.publish], edit: (ctx) => choose(ctx, "Publish changes", PUBLISH) },
  { key: "mode", label: "Protection", show: (p) => MODE[p.mode], edit: (ctx) => choose(ctx, "Protection", MODE) },
  { key: "decider", label: "Check commands with", show: (p) => DECIDER[p.decider], edit: (ctx) => choose(ctx, "Check commands with", DECIDER) },
  {
    key: "network", label: "Network for commands", show: (p) => list(p.network.allowedDomains),
    edit: async (ctx, p) => {
      const domains = await askList(ctx, "Domains commands may reach, e.g. registry.npmjs.org", p.network.allowedDomains);
      return domains && { allowedDomains: domains };
    },
  },
  { key: "allowedPaths", label: "Folders published on their own", show: (p) => list(p.allowedPaths), edit: (ctx, p) => askList(ctx, "Globs published without review, e.g. src/**", p.allowedPaths) },
  { key: "setAsideNewExecutable", label: "Hold back new executable files", show: (p) => onOff(p.setAsideNewExecutable), edit: toggle("setAsideNewExecutable") },
];

const SHOW_ALL = "Show all settings (JSON)";
const DONE = "Done";

export async function editSettings(ctx: ExtensionContext, opts: {
  read: () => { policy: Policy; loaded: string[] };
  files: string[]; // every config source, in order; the first is the user's own file, which this menu edits
  isOn: boolean;
}): Promise<void> {
  const [userFile, ...presets] = opts.files;
  if (!userFile) return;
  const t = ctx.ui.theme;
  for (;;) {
    const { policy } = opts.read();
    const fromPreset = (key: keyof Policy) => settingSource(key, presets);
    const labels = ROWS.map((r) => {
      const preset = fromPreset(r.key);
      return `${r.label}: ${r.show(policy)}${preset ? `  (set by preset ${preset})` : ""}`;
    });
    const header = [
      "tbound settings",
      t.fg("dim", `Saved to ${userFile}. Edit that file by hand or with a script for everything else.`),
      t.fg("dim", opts.isOn ? "Changes apply the next time tbound turns on (/tbound off, then /tbound on)." : "Changes apply at the next /tbound on."),
    ].join("\n");
    const pick = await ctx.ui.select(header, [...labels, SHOW_ALL, DONE]);
    if (pick === SHOW_ALL) {
      ctx.ui.notify(`${JSON.stringify(policy, null, 2)}\n\nUser settings: ${userFile}${presets.length ? `\nPresets: ${presets.join(", ")}` : ""}`, "info");
      continue;
    }
    const row = ROWS[labels.indexOf(pick ?? "")];
    if (!row) return;
    const preset = fromPreset(row.key);
    if (preset) {
      ctx.ui.notify(`"${row.label}" is set by the preset ${preset}, which overrides ${userFile}. Change it there.`, "warning");
      continue;
    }
    const value = await row.edit(ctx, policy);
    if (value === undefined) continue;
    try {
      writeSetting(userFile, row.key, value);
    } catch (err) {
      ctx.ui.notify(`not saved: ${err instanceof Error ? err.message : err}`, "error");
    }
  }
}
