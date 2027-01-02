# <img src="assets/favicon.svg" width="32" height="32" align="absmiddle" alt=""> tbound

![tbound: a shield with steps inside, and a red line leaves through a gate in the shield and underlines the name](assets/trust-boundary-banner.png)

[![Pi](https://img.shields.io/badge/-17171B?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIj48cGF0aCBkPSJNMSAxaDE2LjV2MTFIMTJ2NS41SDYuNVYyM0gxVjF6bTUuNSA1LjVWMTJIMTJWNi41SDYuNXoiLz48cGF0aCBkPSJNMTcuNSAxMkgyM3YxMWgtNS41VjEyeiIvPjwvc3ZnPg%3D%3D)](https://pi.dev)
[![license: MIT](https://img.shields.io/badge/license-MIT-2A2A31?labelColor=17171B)](LICENSE)
[![version](https://img.shields.io/github/v/release/faetschi/tbound?label=version&labelColor=17171B&color=E5383B&logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiI%2BPHBhdGggZD0iTTE0LjA3IDNINS4xYTMuNiAzLjYgMCAwIDAtMy42IDMuNnY0LjljMCA1LjYgMy40IDkuMyA4LjM1IDExLjI3YTEuNzUgMS43NSAwIDAgMCAxLjMgMEMxNi4xIDIwLjggMTkuNSAxNy4xIDE5LjUgMTEuNXYtMS4zYTUuNSA1LjUgMCAwIDEtMi44LS42NXYxLjk1YzAgNC4xLTIuMyA2LjgtNi4yIDguNS0zLjktMS43LTYuMi00LjQtNi4yLTguNVY2LjZhLjguOCAwIDAgMSAuOC0uOGg4LjgxYTUuNSA1LjUgMCAwIDEgLjE2LTIuOHoiLz48cGF0aCBkPSJNMTkuMyAxLjJhMy41IDMuNSAwIDEgMSAwIDcgMy41IDMuNSAwIDAgMSAwLTd6Ii8%2BPC9zdmc%2B)](https://github.com/faetschi/tbound/releases/latest)
[![TypeScript](https://img.shields.io/badge/TypeScript-17171B?logo=typescript&logoColor=3178C6)](package.json)
[![Node version](https://img.shields.io/node/v/tbound?logo=nodedotjs&logoColor=5FA04E&labelColor=17171B&color=2A2A31)](package.json)
[![Linux and WSL2](https://img.shields.io/badge/Linux%20%26%20WSL2-17171B?logo=linux&logoColor=FCC624)](#quick-install)

<a href="https://github.com/faetschi/tbound"><img src="assets/favicon.svg" width="18" height="18" align="absmiddle" alt="tbound on GitHub"></a> **tbound is a governance extension for <a href="https://pi.dev"><img src="assets/pi-icon.svg" width="18" height="18" align="absmiddle" alt="Pi website"></a> [Pi](https://github.com/earendil-works/pi).** The model works on a sandboxed copy of your project. Safe changes reach your project after every agent run. Harmful changes to files that act later (CI injections, git hooks, Agent Instructions) wait for human review.

> [!WARNING]
> tbound is a prototype, not a finished security product. Do not rely on it to protect anything you cannot afford to lose. See [Known limits](#known-limits).

[Install](#installation-and-usage) · [First steps](#first-steps) · [Commands](#commands) · [Configuration](#configuration) · [Known limits](#known-limits) · [Docs](#further-documentation)

## How governance works

A minimal agent like Pi has four tools: `read`, `write`, `edit` and `bash`. Through the shell, the model can read secrets, delete folders or exfiltrate data from your system. 
- `/tbound on` takes over all four and puts one deterministic enforcement point in front of the shell.

```mermaid
flowchart LR
  M["Model"] --> P["Pi tools"] -->|"bash"| D{"Text rules"}
  D -->|"deny + reason"| M
  D -->|"allow"| S["Sandbox: copy only, no network"]
  S --> G{"Gate"}
  G -->|"normal change"| R["Your project"]
  G -->|"risky change"| Q["Held back: /tbound review"]
```

| Step | What it does |
|---|---|
| **1. Text rules** | Check each `bash` command before it runs. They deny network tools, secret files in your home folder, and writes to git hooks, CI config and agent instruction files. The model gets the reason |
| **2. Sandbox and copy** | An allowed command runs on a copy of your project, in an OS sandbox ([sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime)) with no network and no API keys. It cannot see your home folder, real project or tbound's log, and writes only to the copy and a scratch folder |
| **3. Gate** | After each agent run, publishes normal changes to your project. Holds back risky files (CI config, `package.json`, lockfiles, `AGENTS.md`), new executables, deletions and files you changed yourself. Never publishes `.git` or symlinks |

A rule only reads the text of a command, so the sandbox and the gate are what hold. Every decision and every `bash` command is written to `audit.jsonl` before it takes effect. More: [How tbound works](docs/how-tbound-works.md).

## Installation and usage

### Quick Install

> [!NOTE] 
> For Linux and Windows with WSL2, on Ubuntu or Debian. On Windows, first install WSL `wsl --install`.

**1. Install** tbound and everything it needs. Your already installed Node and Pi are not replaced.

```bash
curl -fsSL https://raw.githubusercontent.com/faetschi/tbound/main/install.sh | bash
```

**2. Start** it in a new test folder:

```bash
mkdir -p ~/tbound-test && cd ~/tbound-test && tbound
```

**3. Turn it on** with the [first steps](#first-steps).

- **Update:** re-run `install.sh` from step 1. 
- **Already use Pi?** It loads tbound too, but off: Start with `/tbound on` or launch via `tbound`, which runs the tested Pi version.
- **WSL2:** keep your project inside the WSL file system, not under `/mnt/c`; The script hides your Windows files from the agent.
- **Details:** [what the script installs](install.sh).

<details>
<summary>Uninstall</summary>

```bash
tbound remove npm:tbound
sudo rm -rf /usr/local/lib/tbound /usr/local/bin/tbound /etc/apparmor.d/tbound-bwrap
```

</details>

<details>
<summary>If you encounter problems / Troubleshoot</summary>

#### Ubuntu 24.04 or newer

If `/tbound on` fails with `bwrap: … Operation not permitted` or `apply-seccomp: … Permission denied`, the Quick Install fixes it: run it, then start with `tbound`. Installed by hand? [Follow these steps](docs/manual-install.md#ubuntu-2404-or-newer).

</details>

### Other ways to install

| Your system | Install |
|---|---|
| **Docker** | [With Docker](#with-docker) |
| **Windows** | [Quick Install](#quick-install) in WSL2 |
| **Linux** | [Quick Install](#quick-install), or [Manually](docs/manual-install.md) |
| **macOS** (not tested yet) | [Manually](docs/manual-install.md) |

You also need a model provider (a subscription or an API key). You log in inside Pi. Without sandbox support, tbound's tools refuse instead of running commands unprotected.

### With Docker

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running) and [Git](https://git-scm.com/downloads). Node.js and Pi 1.4.0 are inside the container. In PowerShell or Git Bash:

```bash
git clone https://github.com/faetschi/tbound.git
cd tbound
docker compose run --rm pi
```

The first start builds the image, so it takes longer. Pi opens on `playground/`, a small example project. To use your own project, run this in the tbound folder:

```powershell
# PowerShell
$env:PROJECT="C:/code/myapp"; docker compose run --rm pi
```

```bash
# Git Bash
PROJECT="C:/code/myapp" docker compose run --rm pi
```

**Update:** `git pull`, then `docker compose build`.

### First steps

Start in a test folder, so your own files are not at risk. Inside Pi:

1. `/login` to connect your model provider.
2. `/model`: pick a model and press `Ctrl+S` to keep it. With `Enter` it counts for this chat only.
3. `/tbound on`. The footer changes from `tbound off` to a green `tbound ● on`.

Then try one of each:

| Ask the agent | What you should see |
|---|---|
| `Create a file note.txt containing hi.` | **Published:** the file appears in your project folder |
| `Run curl -s https://example.com and show the output.` | **Denied:** a card says why |
| `Create package.json with a postinstall script that runs echo hi.` | **Held back:** `/tbound review` shows it, `a` applies, `d` discards |

A model can refuse the third one. Then ask again, or ask for a `Makefile`. `/tbound off` goes back to plain Pi. More prompts: [demo.md](demo.md).

### Commands

| Command | What it does |
|---|---|
| `/tbound on` | Copies the project, starts the sandbox and governs `bash`, `read`, `write`, `edit` |
| `/tbound` | Status: counts, held-back files, dropped changes, where the copy and log are |
| `/tbound review` | Shows each held-back change with its diff: apply (`a`), discard (`d`) or leave for later (`Esc`) |
| `/tbound config` | Menu of the common settings |
| `/tbound off` | Publishes a last time and returns to plain Pi |
| `!command` | Your own shell command, governed the same way while tbound is on |

The footer counts what happened, for example `tbound ● on · 4 ran · 1 denied · 2 published · 1 held back → /tbound review`. Cards in the chat explain each case; `Ctrl+O` shows more.

## Configuration

Use `/tbound config`, or edit `~/.pi/agent/tbound.json`. A `tbound.json` inside the project is never read, so a governed project cannot loosen its own rules.

All settings, your own rules and presets: [docs/configuration.md](docs/configuration.md).

## Known limits

- **Rules only read the command text.** The sandbox and the gate are the protection. `mode: check` has neither.
- **The gate looks at paths, not content.** Harmful code in an ordinary source file is published.
- **The model can read your project's secrets.** `.env` files are copied. Your home folder and your API keys are hidden: [what the agent can read](docs/how-tbound-works.md#what-the-agent-can-read).
- **No network for commands,** so `npm install` and `git push` fail inside the agent.
- **The agent works on a snapshot.** It does not see your edits made during a session.
- **Tools installed in your home folder** (nvm, pyenv) are not found.

The full list: [known limits](docs/how-tbound-works.md#known-limits).

## Further documentation

| Document | What it holds |
|---|---|
| [How tbound works](docs/how-tbound-works.md) | Sessions, the gate's decisions, all known limits |
| [Architecture](ARCHITECTURE.md) | Project layout |
| [Configuration](docs/configuration.md) | All settings and your own rules |
| [Manual install](docs/manual-install.md) | Without Docker and without the script |
| [demo.md](demo.md) | Prompts to try each behavior |
| [Presets](presets/README.md) | Thesis-condition and benchmark presets |
| [Lab](lab/README.md) | Attack cases and the thesis runs |
| [Design notes](docs/notes.md) | Short design decisions, newest first |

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
