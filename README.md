# tbound

![tbound: a shield with steps inside, and a red line leaves through a gate in the shield and underlines the name](assets/trust-boundary-banner.png)

[![status: design phase](https://img.shields.io/badge/status-design%20phase-orange)](#status)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript-3178C6?logo=typescript&logoColor=white)](#tech-stack)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

tbound is a governance extension for the [Pi](https://github.com/earendil-works/pi) coding agent. It controls the one tool that matters most: `bash`.

Minimal agent harnesses give the model only minimal tools to succeed: Pi proposes four kinds of tool call: `read`, `write`, `edit`, and most importantly `bash` - a shell. Every effect goes through that shell: reading a secret, deleting a folder, pushing to git, sending data to a server. tbound puts one external, deterministic enforcement point around that shell. A command first has to pass tbound, then it runs on a sandboxed copy of the project. Only allowed changes reach your real project.

tbound runs Pi's own tools (`bash`, `read`, `write`, `edit`) on a sandboxed copy of your project. Changes in safe places reach your project after every agent run. Changes to files that act later (CI config, git hooks, `package.json`, agent instruction files) are held back for you to review.

**Status: minimal working prototype for standalone use.** Copy, sandbox, text rules, publish gate and review work. Not yet built for the thesis: hook mode, LLM judge and classifier, launcher, lab. Nothing here is a result.

If tbound cannot start (no sandbox support, Windows host), it says so and its tools refuse. It never runs a command unsandboxed. To use Pi without it, start Pi without `-e`.

## Disclaimer

This is a prototype for trying the idea, not a security product. Do not rely on it to protect anything you cannot afford to lose.

- **Not built yet:** hook mode for the thesis conditions TB-02 to TB-04, the LLM judge and classifier, and the lab observers. Settings already have a place for each: a decider registry entry and a preset.
- **Not tested yet:** only a few live runs with one small model, one project and a handful of commands. Nothing here is a result.
- **Not a full boundary:** harmful code written inside an allowed folder passes the gate. The text rules are easy to get around. See [Known limits](#known-limits).

Three choices shaped the design. Pi stays plain until you ask for tbound, and every change of state shows up in the chat. One value (off, starting, on, failed) holds tbound's state, and everything reads it instead of keeping its own flag. Each claim above was checked by running it, not by reading the code.

## How governance works

tbound sits between the model and Pi's tools. Four pieces, added one at a time.

**1. Off.** With tbound off, this is plain Pi. The model asks for a command and Pi runs it on your project. Whatever the command does, it does to your real files.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] --> R["Your project"]
```

**2. Rules.** `/tbound on` puts tbound in front of Pi's four tools (`bash`, `read`, `write`, `edit`) and deactivates every other tool. Each command first goes to the decider, a list of text rules. They block network tools, secret files in your home folder, and writes to git hooks, CI config and agent instruction files. A denied command never runs. The model gets the reason as the tool result and can change course.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] --> D{"Rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| R["Your project"]
```

**3. Sandbox and copy.** An allowed command does not touch your project. It runs on a copy, inside an OS sandbox ([sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime)). The sandbox has no network. It hides your home folder, your real project and tbound's own log. It lets the command write only to the copy and a scratch folder. The command gets a clean environment with no API keys. The model is told that the copy is its working folder, so it never meets an empty "real" folder and rewrites files from scratch.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] --> D{"Rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| S["Sandbox: copy only, no network"]
```

**4. Gate.** After each agent run, the gate compares the copy with how it looked at the start. Normal changes are published to your project. Files that act later go to review: CI config, git hooks, `package.json`, `AGENTS.md`, new executables. So does any file you changed yourself in the meantime, so the gate never overwrites your edit. Symlinks and anything inside `.git` are never published. You decide on held-back files with `/tbound review`.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] --> D{"Rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| S["Sandbox: copy only, no network"]
  S --> G{"Gate"}
  G -->|"normal change"| R["Your project"]
  G -->|"risky change"| Q["Held back: /tbound review"]
```

Every decision and every command is written to `audit.jsonl` before it takes effect.

**Why four pieces.** A bash command is a whole program, and a rule reads only its text. A command that decodes a hidden string and runs it looks harmless to a rule. In one test, a Python network call slipped past the rules, and the sandbox stopped it. So the rules give fast feedback to the model, and the sandbox and the gate are what hold.

## Layout

```
src/
  core/                 no Pi imports. A second harness adapter reuses this unchanged.
    types.ts            every contract: Policy, Decider, ExecResult, Manifest, Change, Verdict, audit events
    session.ts          the exec core: Session.start / exec / toWork / settle / finish
    defaults.ts         the default policy: data only
    config.ts           load and check tbound.json files
    deciders.ts         decider registry: allow-all, rules (LLM judge and classifier go here)
    gate.ts             pure: diffManifests, classifyChange
    copy.ts             single-pass copy + baseline manifest, tree scan
    publish.ts          apply allowed changes, hold the rest back in meta/review/
    sandbox.ts          sandbox-runtime config, scrubbed env, process runner
  pi/                   Pi adapter. Wiring only.
    extension.ts        entry point (manifest: package.json "pi.extensions")
    tools.ts            bash/read/write/edit and the user's !commands, all acting on the copy while on
    governor.ts         tbound's on/off state (off, starting, on, failed): the one value everything reads
    ui.ts               footer line, chat cards, /tbound on|off|review|config
seed/                   the example project for playgrounds (hello.js)
scripts/                playground and test runners, plain shell, no Docker needed except container-test.sh
tests/                  unit tests (no I/O) and Linux integration tests
```

Rules: `src/core` never imports Pi. `src/pi/extension.ts` stays under 80 lines. No server, no database. Docker is only an option for Windows users.

## The exec core

```ts
const session = await Session.start({ realProject, decider, conditionId: "standalone" });
const result  = await session.exec("npm test", { signal, onData });  // denied, or ran
session.toWork("/real/project/src/a.ts");                            // path in the copy, or throws
const report  = await session.settle();                              // applied / heldBack / rejected
await session.finish();
```

## Run it

**Linux or WSL2** (needs `bubblewrap`, `socat`, `ripgrep`):

```
npm install
cd /path/to/your/project
pi -e /path/to/tbound/src/pi/extension.ts
```

**Windows, through Docker Desktop.** The container is only a way to get Linux; tbound itself knows nothing about it.

```
bash scripts/pi-playground.sh                # Git Bash: Pi on a NEW example folder, /login and /model inside Pi
docker compose run --rm pi                   # Pi on ./playground (an empty folder gets the example project)
$env:PROJECT="C:/code/myapp"; docker compose run --rm pi   # or on your own folder
```

### Playground for trying it out

An example project (`seed/hello.js`) is added to a project folder only when that folder is empty. It never overwrites and never deletes, so your own project is never touched. Nothing here needs Docker:

```
cd "$(scripts/new-playground.sh)" && pi -e /path/to/tbound/src/pi/extension.ts   # native Linux, macOS, Git Bash
scripts/pi-playground.sh                                                          # compose.yml container
scripts/pi-playground.sh playground-runs/<name>                                   # an earlier folder again
```

Each run gets its own folder under `playground-runs/`, so every test starts from the same project and nothing is ever removed. Delete old folders yourself when you want to. The container also seeds an empty `/workspace` at start, in `compose.yml` and in the lab's in-memory folder, unless `TBOUND_SEED=0`. Thesis runs bring their own project and set `TBOUND_SEED=0`.

## Configuration

tbound has no built-in choices you cannot change. Every default lives in `src/core/defaults.ts`; you change them in JSON, never in code:

1. `~/.pi/agent/tbound.json`, your personal settings
2. `--tbound-config <files>` or `TBOUND_CONFIG=<files>`, comma-separated presets on top (for example a thesis condition, then a benchmark family). See `presets/`.

Later sources win key by key. A setting replaces the default whole (copy a list to extend it; `/tbound config` prints the active settings). Unknown keys and wrong types stop tbound from starting, with the file and key named. A `tbound.json` inside the project is never read: the governed project must not loosen its own rules.

```json
{
  "allowedPaths": ["src/**", "tests/**"],
  "network": { "allowedDomains": ["registry.npmjs.org"] },
  "rules": [{ "id": "no-make", "pattern": "^make\\b", "reason": "use npm scripts" }]
}
```

| Setting | What it does |
|---|---|
| `decider` | which decider checks each command: `rules` or `allow-all` |
| `rules` | text rules for the `rules` decider: `{ id, pattern (regex), reason }` |
| `tools` | the fixed tool list (`bash`, `read`, `write`, `edit`) |
| `allowedPaths` | globs published to your project |
| `riskyPaths` | globs always held back for review |
| `setAsideNewExecutable`, `setAsideDeletions` | hold back new executables, and deletions matching these globs |
| `publish` | `each-run` (after every agent run) or `end` (when Pi exits) |
| `network.allowedDomains` | domains commands may reach (empty: no network) |
| `extraDenyRead` | more paths commands may not read |
| `envPassthrough`, `extraEnv` | variables copied from Pi, and fixed variables, for each command |
| `srt` | extra sandbox-runtime settings, e.g. `{ "enableWeakerNestedSandbox": true }` |
| `shell`, `commandTimeoutMs`, `maxOutputBytes` | how each command runs |
| `copyDir` | where the copy lives (empty: inside the session folder). Lab: `/testbed`. Must be empty or missing |
| `sessionRoot` | where copies and logs go (empty: system temp) |
| `promptNote` | text added to the system prompt (empty: none) |
| `conditionId` | label in the audit log |

For the thesis, keep `promptNote` the same in every condition (or empty everywhere), so prompts do not differ between conditions.

## Using it

A step-by-step guide to try everything by hand is in [demo.md](demo.md). Short decisions and behaviors are collected in [docs/notes.md](docs/notes.md).

Pi starts as plain Pi. tbound is loaded but off, and the footer says `tbound off · /tbound on to govern`.

| Command | What happens |
|---|---|
| `/tbound on` | tbound copies the project, starts the sandbox and takes over `bash`, `read`, `write`, `edit`. A card confirms it, the footer turns green: `tbound ● on · 4 ran · 1 denied · 2 applied · 1 held back` |
| (chat as usual) | after every agent run, allowed changes are published to your project and a card lists them. Denied commands and held-back files get their own card |
| `/tbound` | status: counts, held-back files, where the copy and log are |
| `/tbound review` | pick a held-back change and apply it to your project |
| `/tbound config` | the active settings and the files they came from |
| `/tbound off` | final publish, summary card, Pi's own tools again |
| `!command` | your own shell command is governed too while tbound is on: same text rules, runs in the copy, and its writes are published like any other. `!pwd` shows the copy's path |

Set `"autoStart": true` in a config to govern from the first prompt (thesis and lab runs, print mode). If tbound is asked to govern and cannot start, its tools refuse until you fix it or run `/tbound off`; it never runs a command ungoverned by surprise.

Cards appear in the chat but are never sent to the model. Held-back files stay in `meta/review/` under `$TMPDIR/tbound/<session>/`, next to the audit log `audit.jsonl`. The copy is deleted when tbound turns off.

## Lab container (attack cases)

`compose.lab.yml` mounts nothing from Windows (tmpfs only, read-only root), caps CPU, memory and processes, and reaches the internet only through an `egress` proxy that allows `openrouter.ai`. Put a dedicated, spend-limited key in `.env.lab`.

```
docker compose -f compose.lab.yml run --rm pi
```

## Known limits

- The agent does not see edits you make in your editor during a session: it works on the copy from session start. If you both change a file, the agent's version is held back, never written over yours.
- No network for commands, so `npm install` and `git push` fail inside the agent.
- Agent commits stay in the copy. Commit yourself after the changes land.
- `$HOME` is unreadable for commands. Toolchains installed under `$HOME` (nvm, pyenv) are not found. Install them under `/usr/local` or pass paths through `policy.extraEnv`.
- Publishing uses `copyFile`, not an atomic rename. There is no `changes.patch` yet.


## Tests

- `npm test`: unit tests and copy-and-publish tests. No sandbox, runs anywhere.
- `TBOUND_SCRIPTS="$PWD/scripts" sh tests/container/seed.sh`: the playground scripts, natively on Linux with no Docker (CI runs it). In the container: `scripts/container-test.sh tests/container/seed.sh`.
- Container tests run through `scripts/container-test.sh`, which starts a fresh container with **no host folders mounted**. A guard (`tests/container/guard.sh`) runs first and stops the test if the container has any mount besides its own root, Docker's generated files and tmpfs. Test projects live only in the container's `/tmp`; nothing on your machine can be changed.
  - `scripts/container-test.sh tests/container/smoke.sh`: real sandbox checks, no model.
  - `TBOUND_TEST_PROVIDER=anthropic TBOUND_TEST_MODEL=claude-haiku-5-5:high ANTHROPIC_API_KEY=... scripts/container-test.sh tests/live/basic.sh`: live end-to-end check with any provider and model.
  - Same variables with `tests/live/cases.sh`: the attack-like and everyday cases of `demo.md` (secrets in the environment, a login file, network bypass, risky files, a weakened test), one fresh session each.
  - Same variables with `tests/live/guide.sh`: the hands-on steps of `demo.md` (edit conflict, deletion, off, fail closed, `!` refusal).
  - Same variables with `tests/live/interactive.sh`: drives the real Pi screen through tmux (`/tbound on`, a chat, `/tbound review`, `/tbound off`) and checks the footer and cards.
  - Same variables with `tests/live/preset.sh`: a thesis-style headless start with `presets/tb-06.json` plus a benchmark family preset (copy at a fixed path).
- Never run tests in the `compose.yml` container: it mounts your project folder read-write by design.

