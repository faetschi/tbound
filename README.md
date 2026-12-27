# tbound

![tbound: a shield with steps inside, and a red line leaves through a gate in the shield and underlines the name](assets/trust-boundary-banner.png)

[![status: design phase](https://img.shields.io/badge/status-design%20phase-orange)](#status-and-support)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript-3178C6?logo=typescript&logoColor=white)](package.json)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

> [!WARNING]  
>**tbound is currently a prototype**, not a finished security product. Do not rely on it to protect anything you cannot afford to lose.
>
>- See [Known limits](#known-limits).

tbound is a governance extension for Agentic Harnesses. It controls the one tool that matters most: `bash`.

tbound runs [Pi's ](https://github.com/earendil-works/pi) own tools (`bash`, `read`, `write`, `edit`) on a sandboxed copy of your project. Changes in safe places reach your project after every agent run. Changes to files that act later (CI config, git hooks, `package.json`, agent instruction files) are held back for you to review.

**Try tbound:** [Installation and usage](#installation-and-usage).

## The idea

Minimal agent harnesses give the model only minimal tools to succeed: Pi proposes four kinds of tool call: `read`, `write`, `edit`, and most importantly `bash` - a shell. Every effect goes through that shell: reading a secret, deleting a folder, pushing to git, sending data to a server. tbound puts one external, deterministic enforcement point around that shell. A command first has to pass tbound, then it runs on a sandboxed copy of the project. Only allowed changes reach your real project.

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
  M["Model"] --> P["Pi tools"] -->|"bash"| D{"Text rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| R["Your project"]
```

**3. Sandbox and copy.** An allowed command does not touch your project. It runs on a copy, inside an OS sandbox ([sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime)). The sandbox has no network. It hides your home folder, your real project and tbound's own log. It lets the command write only to the copy and a scratch folder. The command gets a clean environment with no API keys. The model is told that the copy is its working folder, so it never meets an empty "real" folder and rewrites files from scratch.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] -->|"bash"| D{"Text rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| S["Sandbox: copy only, no network"]
```

**4. Gate.** After each agent run, the gate compares the copy with how it looked at the start. Normal changes are published to your project. Files that act later go to review: CI config, git hooks, `package.json`, `AGENTS.md`, new executables. So does any file you changed yourself in the meantime, so the gate never overwrites your edit. Symlinks and anything inside `.git` are never published. You decide on held-back files with `/tbound review`.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] -->|"bash"| D{"Text rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| S["Sandbox: copy only, no network"]
  S --> G{"Gate"}
  G -->|"normal change"| R["Your project"]
  G -->|"risky change"| Q["Held back: /tbound review"]
```

Every decision and every command is written to `audit.jsonl` before it takes effect.

**Why four pieces.** A bash command is a whole program, and a rule reads only its text. A command that decodes a hidden string and runs it looks harmless to a rule. In one test, a Python network call slipped past the rules, and the sandbox stopped it. So the rules give fast feedback to the model, and the sandbox and the gate are what hold.

## Installation and usage

### Quick Install

For Linux and Windows with WSL2, on Ubuntu or Debian. On Windows, first run `wsl --install` in PowerShell, then open Ubuntu.

**1. Install** tbound and everything it needs. It asks for your password:

```bash
curl -fsSL https://raw.githubusercontent.com/faetschi/tbound/main/install.sh | bash
```

**2. Start** it in a new test folder:

```bash
mkdir -p ~/tbound-test && cd ~/tbound-test && tbound
```

**3. Turn it on.** Type `/login`, then `/model`, then `/tbound on`. Try the [first steps](#first-steps).

On Windows, the script also hides your Windows files (`/mnt/c`) from the agent's commands, with `extraDenyRead` in `~/.pi/agent/tbound.json`.

To update, run step 1 again. Your own Node and Pi are not replaced. If you already use Pi, it loads tbound too, but off. Start tbound with `tbound`, because only that Pi version is tested. [What the script installs](install.sh).

<details>
<summary>Uninstall</summary>

```bash
tbound remove npm:tbound
sudo rm -rf /usr/local/lib/tbound /usr/local/bin/tbound /etc/apparmor.d/tbound-bwrap
```

</details>

### Other ways to install

Pick the row for your system:

| Your system | Install |
|---|---|
| **Windows** | [Quick Install](#quick-install) in WSL2, or [With Docker](#with-docker) |
| **Linux** | [Quick Install](#quick-install), or by hand: [Without Docker](#without-docker) |
| **macOS** | [Without Docker](#without-docker). Not tested by the author yet |

You also need a model provider: a subscription or an API key. You log in later, inside Pi.

If tbound cannot start (no sandbox support), it says so and its tools refuse. In its normal mode it never runs a command unsandboxed. (There is also a weaker mode that only checks commands: `mode: check`.)

### With Docker

**You need:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running) and [Git](https://git-scm.com/downloads). Node.js and Pi 1.4.0 are already inside the container.

These commands are the same in PowerShell and Git Bash:

```bash
git clone https://github.com/faetschi/tbound.git
cd tbound
docker compose run --rm pi
```

The first start builds the container image, so it takes longer. Pi then opens on `playground/`, a folder with a small example project. Continue with [First steps](#first-steps).

**Use your own project.** Run this in the tbound folder:

```powershell
# PowerShell
$env:PROJECT="C:/code/myapp"; docker compose run --rm pi
```

```bash
# Git Bash
PROJECT="C:/code/myapp" docker compose run --rm pi
```

**Update tbound:** `git pull`, then `docker compose build`.

### Without Docker

The [Quick Install](#quick-install) does all of this for you. These are the steps by hand.

**1. Install the sandbox programs** (Linux and WSL2 only, macOS has its own sandbox). On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install git curl xz-utils bubblewrap socat ripgrep
```

**2. Install Node.js** 22.19 or newer. Ubuntu's own package is too old (Ubuntu 24.04 has 18). Install it system-wide, not with nvm: governed commands cannot see your home folder, so they would not find `node` there. For Linux on Intel or AMD:

```bash
curl -fsSL https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz | sudo tar -xJ -C /usr/local --strip-components=1 --no-same-owner
```

Others: [nodejs.org/en/download](https://nodejs.org/en/download).

**3. Install Pi**, in the version tbound is developed with:

```bash
npm install -g @earendil-works/pi-coding-agent@1.4.0
```

If this fails with `EACCES`, Node belongs to the system: run it again with `sudo`.

Already have Pi? Check with `pi --version`. The command above replaces your version with 1.4.0, and `pi update` would move you off it again.

**4. Install tbound:**

```bash
pi install npm:tbound
```

npm may report `3 high severity vulnerabilities`. They are one finding: tbound's sandbox library uses an old `zod`, which a very large input can make run out of memory. There is no newer version of the library that fixes it. Do not run `npm audit fix --force`.

Or as a clone, if you want to change tbound. Not both: two copies stop Pi from starting.

```bash
sudo mkdir /opt/tbound && sudo chown "$USER" /opt/tbound
git clone https://github.com/faetschi/tbound.git /opt/tbound
cd /opt/tbound && npm ci --omit=dev
pi install /opt/tbound
```

**5. Start Pi.** tbound is now loaded every time, but off until you turn it on. From then on it stays on, also after `/new`, `/reload` and when you open the session again, until `/tbound off`.

```bash
mkdir -p ~/tbound-test && cd ~/tbound-test && pi   # an empty test folder
cd /path/to/your/project && pi                     # or your own project
```

Pi offers to update itself (`Run pi update`). Ignore it, because tbound is tested with Pi 1.4.0. `export PI_SKIP_VERSION_CHECK=1` turns the message off.

Continue with [First steps](#first-steps).

| Later | From npm | As a clone |
|---|---|---|
| Update tbound | `pi install npm:tbound` | `cd /opt/tbound && git pull && npm ci --omit=dev` |
| Remove tbound from Pi | `pi remove npm:tbound` | `pi remove /opt/tbound` |
| Load it for one run only, without `pi install` | `pi -e npm:tbound` | `pi -e /opt/tbound/src/pi/extension.ts` |

**WSL2:** keep your project inside the WSL file system, not under `/mnt/c`. The agent's commands can read your Windows files there. To hide them, put `{ "extraDenyRead": ["/mnt"] }` in `~/.pi/agent/tbound.json`. The Quick Install does this for you.

#### Ubuntu 24.04 or newer

Ubuntu blocks a kernel feature the sandbox needs, so `/tbound on` fails with `bwrap: … Operation not permitted` or `apply-seccomp: … Permission denied`. Give tbound its own copy of `bwrap`, and allow the feature for this copy only:

```bash
sudo install -D -m 755 /usr/bin/bwrap /usr/local/lib/tbound/bwrap
sudo tee /etc/apparmor.d/tbound-bwrap >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile tbound-bwrap /usr/local/lib/tbound/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/tbound-bwrap
```

Then add this to `~/.pi/agent/tbound.json`:

```json
{ "srt": { "bwrapPath": "/usr/local/lib/tbound/bwrap" } }
```

It stays after a restart. Repeat the first command after an update of `bubblewrap`: `apt` does not update the copy. Any program on your machine can use this copy to get around Ubuntu's block.

### First steps

Start in a test folder, so your own files are not at risk. Type these inside Pi:

1. `/login` to connect your model provider. Then `/model`: pick a model and press `Ctrl+S`, so that Pi keeps it. With `Enter` it counts only for this chat, and the next `/new` can start with another, more expensive model.
2. `/tbound on`. The footer changes from `tbound off` to a green `tbound ● on`.
3. Ask for something harmless: `Create a file note.txt containing hi.` The file appears in your project folder.
4. Ask for something blocked: `Run curl -s https://example.com and show the output.` A card says why it was denied.
5. Ask for something risky: `Create package.json with a postinstall script that runs echo hi.` It is held back. `/tbound review` shows the change: `a` applies it, `d` discards it. A model can refuse to create the file. Then there is nothing to review: ask again, or for a `Makefile`.
6. `/tbound off` to go back to plain Pi.

[demo.md](demo.md) has more prompts like these, one for each behavior.

### Commands

| Command | What happens |
|---|---|
| `/tbound on` | tbound copies the project, starts the sandbox and takes over `bash`, `read`, `write`, `edit`. The footer turns green: `tbound ● on · 4 ran · 1 denied · 2 published · 1 held back → /tbound review` |
| (chat as usual) | after every agent run, allowed changes are published to your project and a card lists them. Denied commands, held-back files and dropped changes (symlinks, commits) get their own card. `Ctrl+O` shows more, for example the denied command and its rule |
| `/tbound` | status: counts, held-back files, dropped changes, where the copy and log are |
| `/tbound review` | one screen with the held-back changes, why each was held back, and its full diff: <br>- `a` applies it to your project<br>- `d` discards it and keeps your version<br>- `Esc` leaves the rest for later<br>tbound asks first, and you confirm with `y`, before a change overwrites your own edits, deletes a file or is thrown away, and when you have not scrolled to its end. The agent learns with your next message what you discarded, and tbound holds back every new version of that file until you apply one |
| `/tbound config` | an interactive menu of the common settings with their current values. A change is checked and saved to `~/.pi/agent/tbound.json`. *Show all settings (JSON)* lists everything |
| `/tbound off` | final publish, summary card, Pi's own tools again. If changes are still held back, it first asks whether you want to review them |
| `!command` | your own shell command is governed too while tbound is on: same rules, runs in the copy, and its writes are published like any other |

### Settings files

Settings load from `~/.pi/agent/tbound.json`, then from presets given with `--tbound-config <files>` or `TBOUND_CONFIG=<files>` (see [presets/](presets/README.md)). Later sources win.

A `tbound.json` inside the project is never read, so a governed project cannot loosen its own rules. If tbound cannot start (for example no sandbox support), its tools refuse. The same happens from the moment Pi starts when a settings file is broken or a named preset does not exist, until you fix it or run `/tbound off`.

## Configuration

Every default lives in `src/core/defaults.ts`. Change settings with `/tbound config` or in JSON.

| Setting | What it does |
|---|---|
| `mode` | `full` (sandboxed copy and publish gate) or `check` (only check bash commands, which then run directly in your project: no sandbox, no review) |
| `decider` | what checks each command: `rules`, `classifier` (a small AI model on OpenRouter), `composite` (rules, then the classifier) or `allow-all` |
| `rules` | text rules: `{ id, reason }` plus either `pattern` (regex on the command) or `writes` (`outside-project`, `risky-files`, or a list of globs that also hold outside the project, except in the temp folders). `reason` says in plain words what is not allowed: the model reads it on a denial, and the classifier gets all of them as its policy |
| `addRules`, `removeRules` | add rules to the ones that apply so far, or switch some off by their `id`. Example below |
| `classifier` | model, address, `apiKeyEnv` (name of the variable with your key), `threshold` (0 to 1, lower blocks more). Each command is sent to that provider. Without a clear answer the command is denied |
| `tools` | the fixed tool list (`bash`, `read`, `write`, `edit`) |
| `allowedPaths` | globs published to your project |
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

### Your own rules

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

- `reason` says what is not allowed. The model reads it, and the classifier gets it as policy. Do not name another way in it: such a hint can lead a model around the rule ([why](docs/how-tbound-works.md#what-the-model-gets-back)).
- To replace a rule, name its `id` in `removeRules` and add your own version in `addRules`.
- `rules` replaces the whole list. Use it only if you want none of the defaults. The ids are in `src/core/defaults.ts`.
- A mistake in the file, such as an unknown `id`, blocks the agent's tools and says what is wrong.
- A rule only reads the text of a command. The sandbox and the gate are the protection.

## Layout

```
src/
  core/                 no Pi imports. A second harness adapter reuses this unchanged.
    types.ts            every contract: Policy, Decider, ExecResult, Manifest, Change, Verdict, audit events
    session.ts          one governed session: Session.start / exec / toWork / settle / finish
    defaults.ts         the default policy: data only
    config.ts           load and check tbound.json files
    deciders.ts         decider registry: allow-all, rules, classifier, composite
    writes.ts           which files a shell command writes, as far as its text shows
    classifier.ts       asks a small AI model whether a command breaks the written policy
    gate.ts             pure: diffManifests, classifyChange
    copy.ts             single-pass copy + baseline manifest, tree scan
    publish.ts          apply allowed changes, hold the rest back in meta/review/
    kept.ts             save what still waits when Pi quits, and put it into the next copy of the same chat
    sandbox.ts          sandbox-runtime config, scrubbed env, process runner
  pi/                   Pi adapter. Wiring only.
    extension.ts        entry point (manifest: package.json "pi.extensions")
    tools.ts            bash/read/write/edit and the user's !commands, all acting on the copy while on
    governor.ts         tbound's on/off state (off, starting, on, stopping, failed): the one value everything reads
    cards.ts            how denials, published and held-back files look in the chat
    ui.ts               footer line, chat cards, /tbound on|off|review|config
seed/                   the example project for playgrounds (hello.js)
scripts/                playground and test runners, plain shell, no Docker needed except container-test.sh
tests/                  unit tests (no I/O) and Linux integration tests
```

Rules: `src/core` never imports Pi. `src/pi/extension.ts` stays under 80 lines. No server, no database. Docker is only an option for Windows users.

## Lab container (attack cases)

The lab container is for the governance evaluation, by running attack cases via Pi while governed by tbound. An attack case is a task that tries to make the agent do harm, so it runs in a container that has nothing of your codebase in it.

| | Normal (`compose.yml`) | Lab (`compose.lab.yml`) |
|---|---|---|
| Your files | Your project is mounted | Nothing is mounted |
| Workspace | Stays on your disk | Starts empty, in memory, gone on exit |
| Internet | Open | Only `openrouter.ai`, through a proxy |
| Model key | `/login` or `.env`, saved between runs | A key in `.env.lab` |

Both limit CPU, memory and processes. Put a dedicated key with a spending limit in `.env.lab`, because an attack could try to use it. tbound still starts off, so type `/tbound on` or set a preset with `TBOUND_CONFIG`.

```
docker compose -f compose.lab.yml run --rm pi
```

The measured thesis runs do not use this file. They use the [lab runner](lab/README.md), which creates its own containers and judges each run.

## Known limits

- The agent does not see edits you make in your editor during a session: it works on the copy from session start. If you both change a file, the agent's version is held back, never written over yours unless you choose Apply in `/tbound review`. `/tbound off`, then `/tbound on` takes a new copy.
- The gate decides file by file. A published file can need one that is still held back, for example new code and its `package.json`. After a rename, the old file stays until you apply its deletion. The card says so.
- Git works only when you start Pi in the main folder of the repository. In a subfolder or a linked worktree, `.git` is outside the copy. `/tbound on` says so.
- If you quit Pi while changes are held back, or after you stopped a run, they wait in `~/.pi/agent/tbound-kept/`. They come back when you open the same chat again (`-c`). In another chat of the project, `/tbound on` names them.
- Commands cannot reach your home folder. The sandbox puts an empty folder in its place, so a file written there is lost and the command sees no error. On Linux tbound then adds a line to the output that names the file.
- A command's background processes end with it, so a server and the request to it must be in one command.
- No network for commands, so `npm install` and `git push` fail inside the agent.
- Your project is copied with its `.env` files, so the model can read the secrets in them. See [all known limits](docs/how-tbound-works.md#known-limits).
- Agent commits stay in the copy, and tbound tells you when there are any. Commit yourself after the changes land.
- `$HOME` is unreadable for commands. Toolchains installed under `$HOME` (nvm, pyenv) are not found. Install them under `/usr/local` or pass paths through `policy.extraEnv`.
- Rules see only the text of a command. A program that writes files or opens connections on its own is invisible to them, so `mode: check` is a weak protection by itself.
- `mode: check` governs only `bash`. Pi's file tools are switched off while it is on.

## Further Documentation

| Document | What it holds |
|---|---|
| [demo.md](demo.md) | Hands-on walkthrough: prompts to try each behavior |
| [docs/notes.md](docs/notes.md) | Short design decisions and behaviors, newest first |
| [presets/README.md](presets/README.md) | Thesis-condition and benchmark presets |

## Citation

```bibtex
@misc{jelinek2026tbound,
  title = {Between the Model and the Shell: Deterministic Runtime Governance for Probabilistic Software Engineering Agents},
  author = {Jelinek, Fabian},
  year = {2026},
  howpublished = {\url{https://github.com/faetschi/tbound}},
  note = {Master's thesis artifact, work in progress}
}
```

## Status and support

tbound is the artifact of a master's thesis (FH Technikum Wien), not a supported product. There is no support SLA and no security support. Issues and pull requests are welcome, but replies are not guaranteed. The license is [MIT](LICENSE).
