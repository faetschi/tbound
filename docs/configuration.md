# Configuration

Every default lives in [`src/core/defaults.ts`](../src/core/defaults.ts). Change settings with `/tbound config` or in JSON.

| Setting | What it does |
|---|---|
| `mode` | `full` (sandboxed copy and publish gate) or `check` (only check bash commands, which then run directly in your project: no sandbox, no review) |
| `decider` | what checks each command: `rules`, `classifier` (a small AI model on OpenRouter), `composite` (rules, then the classifier) or `allow-all` |
| `rules` | text rules: `{ id, reason }` plus either `pattern` (regex on the command) or `writes` (`outside-project`, `risky-files`, or a list of globs that also hold outside the project, except in the temp folders). `reason` says in plain words what is not allowed: the model reads it on a denial, and the classifier gets all of them as its policy |
| `addRules`, `removeRules` | add rules to the ones that apply so far, or switch some off by their `id`. Example below |
| `classifier` | model, address, `apiKeyEnv` (name of the variable with your key), `threshold` (0 to 1, lower blocks more). Each command is sent to that provider. Without a clear answer the command is denied |
| `tools` | the fixed tool list (`bash`, `read`, `write`, `edit`) |
| `allowedPaths` | globs the gate publishes to your project (default: `**`, the whole project). [Example below](#which-folders-are-published) |
| `riskyPaths` | globs always held back for review, and what a `risky-files` rule means |
| `neverPublish` | names of folders that stay in the copy, because they only work where they were made (default: `node_modules`, `.venv`, `venv`) |
| `setAsideNewExecutable`, `setAsideDeletions` | hold back new executables, and deletions matching these globs (default: every file. Empty: none) |
| `publish` | `each-run` (after every agent run) or `end` (when Pi exits) |
| `autoStart` | govern from the first prompt, without `/tbound on` (thesis and lab runs, print mode) |
| `network.allowedDomains` | domains commands may reach (empty: no network) |
| `extraDenyRead` | more paths commands may not read |
| `extraAllowWrite` | more folders commands may write to (empty: only the copy and a scratch folder). Changes there do not go through the gate. Thesis runs: `/tmp` |
| `envPassthrough`, `extraEnv` | variables copied from Pi, and fixed variables, for each command |
| `srt` | extra sandbox-runtime settings, e.g. `{ "enableWeakerNestedSandbox": true }` |
| `shell`, `commandTimeoutMs` | how each command runs |
| `copyDir` | where the copy lives (empty: inside the session folder). Lab: `/testbed`. Must be empty or missing |
| `sessionRoot` | where copies and logs go (empty: system temp) |
| `logToStderr` | also write each log line to stderr. The lab uses it, because a command can delete the log in `check` mode |
| `promptNote` | text added to the system prompt (empty: none, and no hints in the output of commands either). Thesis: the same in every condition |
| `conditionId` | label in the audit log |

`/tbound config` is a menu of the common settings with their current values. A change is checked and saved to `~/.pi/agent/tbound.json`. *Show all settings (JSON)* lists everything.

## Settings files

Settings load from `~/.pi/agent/tbound.json`, then from presets given with `--tbound-config <files>` or `TBOUND_CONFIG=<files>` (see [presets/](../presets/README.md)). Later sources win.

A `tbound.json` inside the project is never read, so a governed project cannot loosen its own rules. If tbound cannot start (for example no sandbox support), its tools refuse. The same happens from the moment Pi starts when a settings file is broken or a named preset does not exist, until you fix it or run `/tbound off`.

## Your own rules

The quickest way is `/tbound config`, then *Text rules*. There you switch a rule off or on, or add one by typing a command such as `npm publish`.

The same in `~/.pi/agent/tbound.json`. The default rules stay, one is added and one is switched off:

```json
{
  "addRules": [
    { "id": "no-publish", "pattern": "\\bnpm\\s+publish\\b", "reason": "publishing packages is not allowed" }
  ],
  "removeRules": ["network-server"]
}
```

- `reason` says what is not allowed. The model reads it, and the classifier gets it as policy. Do not name another way in it: such a hint can lead a model around the rule ([why](how-tbound-works.md#what-the-model-gets-back)).
- To replace a rule, name its `id` in `removeRules` and add your own version in `addRules`.
- `rules` replaces the whole list. Use it only if you want none of the defaults. The ids are in `src/core/defaults.ts`.
- A mistake in the file, such as an unknown `id`, blocks the agent's tools and says what is wrong.
- A rule only reads the text of a command. The sandbox and the gate are the protection.

## Which folders are published

By default the gate publishes changes anywhere in your project, except the files it [drops or holds back](how-tbound-works.md#how-the-gate-decides). To publish only some folders, use `/tbound config`, then *Folders published on their own*, or `~/.pi/agent/tbound.json`:

```json
{
  "allowedPaths": ["src/**", "tests/**"]
}
```

- A change anywhere else, for example in `docs/`, is held back for your review.
- The list replaces the default. It does not add to it.
- Files in `riskyPaths`, such as `package.json`, are held back inside these folders too.
