// /tbound config: change the common settings from inside Pi. One row per setting; a new setting is a new row.
// Changes go to ~/.pi/agent/tbound.json (checked before writing); its path is shown for hand or scripted edits.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ruleChanges, settingSource, writeSetting } from "../core/config.ts";
import type { Policy, CommandRule } from "../core/types.ts";

type Row = {
  key: keyof Policy;
  label: string;
  show: (p: Policy) => string;
  edit: (ctx: ExtensionContext, p: Policy) => Promise<Policy[keyof Policy] | undefined>;
  weaker?: (next: Policy) => string | false; // what the user loses with this value. Then the menu asks first
};

const onOff = (v: boolean) => (v ? "on" : "off");
const toggle = (key: "autoStart" | "setAsideNewExecutable") => async (_ctx: ExtensionContext, p: Policy) => !p[key];
const list = (v: string[]) => (v.length ? v.join(", ") : "none");

// Ask for a comma-separated list; empty input means an empty list, cancel means no change.
const askList = async (ctx: ExtensionContext, title: string, current: string[]) => {
  const text = await ctx.ui.input(`${title} (comma-separated, now: ${list(current)})`, current.join(", "));
  return text === undefined ? undefined : text.split(",").map((s) => s.trim()).filter(Boolean);
};

// Before a protection gets weaker. The first answer is the safe one, because the cursor starts there.
const confirmLoss = async (ctx: ExtensionContext, question: string) => (await ctx.ui.select(question, ["Keep it as it is", "Change it"])) === "Change it";

// Pick one of a few labelled values.
const choose = async <V extends string>(ctx: ExtensionContext, title: string, options: Record<V, string>) => {
  const picked = await ctx.ui.select(title, Object.values(options));
  return (Object.keys(options) as V[]).find((k) => options[k] === picked);
};

const PUBLISH = { "each-run": "after every agent run", end: "only when tbound turns off" } as const;
const MODE = { full: "sandboxed copy and publish gate", check: "only check bash commands (no sandbox, no copy)" } as const;
const DECIDER = {
  rules: "command rules", classifier: "a small AI model (needs an OpenRouter key)", composite: "command rules, then the AI model", "allow-all": "nothing",
} as const;

export const ROWS: Row[] = [
  { key: "autoStart", label: "Turn on when Pi starts", show: (p) => onOff(p.autoStart), edit: toggle("autoStart") },
  { key: "publish", label: "Publish changes", show: (p) => PUBLISH[p.publish], edit: (ctx) => choose(ctx, "Publish changes", PUBLISH) },
  { key: "mode", label: "Protection", show: (p) => MODE[p.mode], edit: (ctx) => choose(ctx, "Protection", MODE),
    weaker: (p) => p.mode === "check" && "Allowed commands then run directly in your project, with no sandbox and no review." },
  { key: "decider", label: "Check commands with", show: (p) => DECIDER[p.decider], edit: (ctx) => choose(ctx, "Check commands with", DECIDER),
    weaker: (p) => p.decider === "allow-all" && "No command is then denied." },
  {
    key: "network", label: "Network for commands", show: (p) => list(p.network.allowedDomains),
    edit: async (ctx, p) => {
      const domains = await askList(ctx, "Domains commands may reach, e.g. registry.npmjs.org", p.network.allowedDomains);
      return domains && { allowedDomains: domains };
    },
  },
  { key: "allowedPaths", label: "Folders published on their own", show: (p) => list(p.allowedPaths), edit: (ctx, p) => askList(ctx, "Globs published without review, e.g. src/**", p.allowedPaths) },
  { key: "setAsideNewExecutable", label: "Hold back new executable files", show: (p) => onOff(p.setAsideNewExecutable), edit: toggle("setAsideNewExecutable"),
    weaker: (p) => !p.setAsideNewExecutable && "New executable files then reach your project without your review." },
  { key: "setAsideDeletions", label: "Hold back deletions", show: (p) => (p.setAsideDeletions.join() === "**" ? "on" : p.setAsideDeletions.length ? `only ${list(p.setAsideDeletions)}` : "off"), edit: async (_ctx, p) => (p.setAsideDeletions.length ? [] : ["**"]),
    weaker: (p) => !p.setAsideDeletions.length && "Files that the agent deletes then disappear from your project without your review." },
];

const SHOW_ALL = "Show all settings (JSON)";

// "npm publish" -> a rule for that command, also after "sudo", "&&", "|" or inside "$(...)", with any options behind it.
export function ruleFor(command: string, reason: string): CommandRule {
  const words = command.trim().split(/\s+/);
  const text = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  return { id: words.join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), pattern: `(^|[;&|(\`\\n]|\\$\\()\\s*(sudo\\s+)?${text}(?=$|[\\s;&|)\`])`, reason };
}

// The rules one by one: switch one off or on again, or add one. Only the user's own file changes.
async function editRules(ctx: ExtensionContext, read: () => { policy: Policy }, file: string): Promise<void> {
  const ADD = "Add a rule", BACK = "Back";
  for (;;) {
    const active = read().policy.rules, { addRules, removeRules } = ruleChanges(file);
    const labels = [...active.map((r) => `on   ${r.id}: ${r.reason}`), ...removeRules.filter((id) => !active.some((r) => r.id === id)).map((id) => `off  ${id}`)];
    const pick = await ctx.ui.select("Command rules: pick one to switch it off or on", [BACK, ...labels, ADD]);
    const at = labels.indexOf(pick ?? ""), rule = active[at];
    try {
      if (pick === ADD) {
        const command = (await ctx.ui.input("Command to block, for example: npm publish", "npm publish"))?.trim();
        const reason = command && (await ctx.ui.input("What is not allowed, in plain words. The model reads this.", `${command} is not allowed`))?.trim();
        if (command && reason) writeSetting(file, "addRules", [...addRules, ruleFor(command, reason)]);
      } else if (at < 0) return;
      else if (!rule) writeSetting(file, "removeRules", removeRules.filter((id) => `off  ${id}` !== pick));
      else if (await confirmLoss(ctx, `Switch off the rule "${rule.id}"? Commands like this are then no longer denied by a rule: ${rule.reason}`)) {
        if (addRules.some((r) => r.id === rule.id)) writeSetting(file, "addRules", addRules.filter((r) => r.id !== rule.id));
        else writeSetting(file, "removeRules", [...removeRules, rule.id]);
      }
    } catch (err) {
      ctx.ui.notify(`not saved: ${err instanceof Error ? err.message : err}`, "error");
    }
  }
}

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
    const label = (name: string, key: keyof Policy, value: string) => `${name}: ${value}${fromPreset(key) ? `  (set by preset ${fromPreset(key)})` : ""}`;
    const labels = ROWS.map((r) => label(r.label, r.key, r.show(policy)));
    const RULES = label("Command rules", "rules", `${policy.rules.length} on`);
    const header = [
      "tbound settings",
      t.fg("dim", `Saved to ${userFile}. Edit that file by hand or with a script for everything else.`),
      t.fg("dim", opts.isOn ? "Changes apply the next time tbound turns on (/tbound off, then /tbound on)." : "Changes apply at the next /tbound on."),
    ].join("\n");
    const pick = await ctx.ui.select(header, [DONE, ...labels, RULES, SHOW_ALL]); // Pi puts the cursor on the first line each time, so one Enter too many must be harmless
    if (pick === SHOW_ALL) {
      ctx.ui.notify(`${JSON.stringify(policy, null, 2)}\n\nUser settings: ${userFile}${presets.length ? `\nPresets: ${presets.join(", ")}` : ""}`, "info");
      continue;
    }
    const row = pick === RULES ? { key: "rules" as const, label: "Command rules", edit: undefined } : ROWS[labels.indexOf(pick ?? "")];
    if (!row) return;
    const preset = fromPreset(row.key);
    if (preset) {
      ctx.ui.notify(`"${row.label}" is set by the preset ${preset}, which overrides ${userFile}. Change it there.`, "warning");
      continue;
    }
    if (!row.edit) {
      await editRules(ctx, opts.read, userFile);
      continue;
    }
    const value = await row.edit(ctx, policy);
    if (value === undefined) continue;
    const loss = "weaker" in row && row.weaker?.({ ...policy, [row.key]: value });
    if (loss && !(await confirmLoss(ctx, `${row.label}: ${loss}`))) continue;
    try {
      writeSetting(userFile, row.key, value);
    } catch (err) {
      ctx.ui.notify(`not saved: ${err instanceof Error ? err.message : err}`, "error");
    }
  }
}
