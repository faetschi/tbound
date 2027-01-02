# tbound

![tbound: a shield with steps inside, and a red line leaves through a gate in the shield and underlines the name](assets/trust-boundary-banner.png)

[![Pi](https://img.shields.io/badge/-000?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIj48cGF0aCBkPSJNMSAxaDE2LjV2MTFIMTJ2NS41SDYuNVYyM0gxVjF6bTUuNSA1LjVWMTJIMTJWNi41SDYuNXoiLz48cGF0aCBkPSJNMTcuNSAxMkgyM3YxMWgtNS41VjEyeiIvPjwvc3ZnPg%3D%3D)](https://pi.dev)
[![Antigravity (planned)](https://img.shields.io/badge/-000?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIj48cGF0aCBkPSJNMjEuNzUxIDIyLjYwN2MxLjM0IDEuMDA1IDMuMzUuMzM1IDEuNTA4LTEuNTA4QzE3LjczIDE1Ljc0IDE4LjkwNCAxIDEyLjAzNyAxIDUuMTcgMSA2LjM0MiAxNS43NC44MTUgMjEuMWMtMi4wMSAyLjAwOS4xNjcgMi41MTEgMS41MDcgMS41MDYgNS4xOTItMy41MTcgNC44NTctOS43MTQgOS43MTUtOS43MTQgNC44NTcgMCA0LjUyMiA2LjE5NyA5LjcxNCA5LjcxNXoiLz48L3N2Zz4%3D)](https://antigravity.google)
[![OpenAI Codex (planned)](https://img.shields.io/badge/-000?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIj48cGF0aCBkPSJNOS4yMDUgOC42NTh2LTIuMjZjMC0uMTkuMDcyLS4zMzMuMjM4LS40MjhsNC41NDMtMi42MTZjLjYxOS0uMzU3IDEuMzU2LS41MjMgMi4xMTctLjUyMyAyLjg1NCAwIDQuNjYyIDIuMjEyIDQuNjYyIDQuNTY2IDAgLjE2NyAwIC4zNTctLjAyNC41NDdsLTQuNzEtMi43NTlhLjc5Ny43OTcgMCAwMC0uODU2IDBsLTUuOTcgMy40NzN6bTEwLjYwOSA4LjhWMTIuMDZjMC0uMzMzLS4xNDMtLjU3LS40MjktLjczN2wtNS45Ny0zLjQ3MyAxLjk1LTEuMTE4YS40MzMuNDMzIDAgMDEuNDc2IDBsNC41NDMgMi42MTdjMS4zMDkuNzYgMi4xODkgMi4zNzggMi4xODkgMy45NDggMCAxLjgwOC0xLjA3IDMuNDczLTIuNzYgNC4xNjN6TTcuODAyIDEyLjcwM2wtMS45NS0xLjE0MmMtLjE2Ny0uMDk1LS4yMzktLjIzOC0uMjM5LS40MjhWNS44OTljMC0yLjU0NSAxLjk1LTQuNDcyIDQuNTkxLTQuNDcyIDEgMCAxLjkyNy4zMzMgMi43MTIuOTI4TDguMjMgNS4wNjdjLS4yODUuMTY2LS40MjguNDA0LS40MjguNzM3djYuODk4ek0xMiAxNS4xMjhsLTIuNzk1LTEuNTd2LTMuMzNMMTIgOC42NThsMi43OTUgMS41N3YzLjMzTDEyIDE1LjEyOHptMS43OTYgNy4yM2MtMSAwLTEuOTI3LS4zMzItMi43MTItLjkyN2w0LjY4Ni0yLjcxMmMuMjg1LS4xNjYuNDI4LS40MDQuNDI4LS43Mzd2LTYuODk4bDEuOTc0IDEuMTQyYy4xNjcuMDk1LjIzOC4yMzguMjM4LjQyOHY1LjIzM2MwIDIuNTQ1LTEuOTc0IDQuNDcyLTQuNjE0IDQuNDcyem0tNS42MzctNS4zMDNsLTQuNTQ0LTIuNjE3Yy0xLjMwOC0uNzYxLTIuMTg4LTIuMzc4LTIuMTg4LTMuOTQ4QTQuNDgyIDQuNDgyIDAgMDE0LjIxIDYuMzI3djUuNDIzYzAgLjMzMy4xNDMuNTcxLjQyOC43MzhsNS45NDcgMy40NDktMS45NSAxLjExOGEuNDMyLjQzMiAwIDAxLS40NzYgMHptLS4yNjIgMy45Yy0yLjY4OCAwLTQuNjYyLTIuMDIxLTQuNjYyLTQuNTE5IDAtLjE5LjAyNC0uMzguMDQ3LS41N2w0LjY4NiAyLjcxYy4yODYuMTY3LjU3MS4xNjcuODU2IDBsNS45Ny0zLjQ0OHYyLjI2YzAgLjE5LS4wNy4zMzMtLjIzNy40MjhsLTQuNTQzIDIuNjE2Yy0uNjE5LjM1Ny0xLjM1Ni41MjMtMi4xMTcuNTIzem01Ljg5OSAyLjgzYTUuOTQ3IDUuOTQ3IDAgMDA1LjgyNy00Ljc1NkMyMi4yODcgMTguMzM5IDI0IDE1Ljg0IDI0IDEzLjI5NmMwLTEuNjY1LS43MTMtMy4yODItMS45OTgtNC40NDguMTE5LS41LjE5LS45OTkuMTktMS40OTggMC0zLjQwMS0yLjc1OS01Ljk0Ny01Ljk0Ni01Ljk0Ny0uNjQyIDAtMS4yNi4wOTUtMS44OC4zMUE1Ljk2MiA1Ljk2MiAwIDAwMTAuMjA1IDBhNS45NDcgNS45NDcgMCAwMC01LjgyNyA0Ljc1N0MxLjcxMyA1LjQ0NyAwIDcuOTQ1IDAgMTAuNDljMCAxLjY2Ni43MTMgMy4yODMgMS45OTggNC40NDgtLjExOS41LS4xOSAxLS4xOSAxLjQ5OSAwIDMuNDAxIDIuNzU5IDUuOTQ2IDUuOTQ2IDUuOTQ2LjY0MiAwIDEuMjYtLjA5NSAxLjg4LS4zMDlhNS45NiA1Ljk2IDAgMDA0LjE2MiAxLjcxM3oiLz48L3N2Zz4%3D)](https://openai.com/codex)
[![Claude Code (planned)](https://img.shields.io/badge/-D97757?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIj48cGF0aCBkPSJNNC43MDkgMTUuOTU1bDQuNzItMi42NDcuMDgtLjIzLS4wOC0uMTI4SDkuMmwtLjc5LS4wNDgtMi42OTgtLjA3My0yLjMzOS0uMDk3LTIuMjY2LS4xMjItLjU3MS0uMTIxTDAgMTEuNzg0bC4wNTUtLjM1Mi40OC0uMzIxLjY4Ni4wNiAxLjUyLjEwMyAyLjI3OC4xNTggMS42NTIuMDk3IDIuNDQ5LjI1NWguMzg5bC4wNTUtLjE1Ny0uMTM0LS4wOTgtLjEwMy0uMDk3LTIuMzU4LTEuNTk2LTIuNTUyLTEuNjg4LTEuMzM2LS45NzItLjcyNC0uNDkxLS4zNjQtLjQ2Mi0uMTU4LTEuMDA4LjY1Ni0uNzIyLjg4MS4wNi4yMjUuMDYxLjg5My42ODYgMS45MDggMS40NzYgMi40OTEgMS44MzMuMzY1LjMwNC4xNDUtLjEwMy4wMTktLjA3My0uMTY0LS4yNzQtMS4zNTUtMi40NDYtMS40NDYtMi40OS0uNjQ0LTEuMDMyLS4xNy0uNjE5YTIuOTcgMi45NyAwIDAxLS4xMDQtLjcyOUw2LjI4My4xMzQgNi42OTYgMGwuOTk2LjEzNC40Mi4zNjQuNjIgMS40MTQgMS4wMDIgMi4yMjkgMS41NTUgMy4wMy40NTYuODk4LjI0My44MzIuMDkxLjI1NWguMTU4VjkuMDFsLjEyOC0xLjcwNi4yMzctMi4wOTUuMjMtMi42OTUuMDgtLjc2LjM3Ni0uOTEuNzQ3LS40OTIuNTg0LjI4LjQ4LjY4NS0uMDY3LjQ0NC0uMjg2IDEuODUxLS41NTkgMi45MDMtLjM2NCAxLjk0MmguMjEybC4yNDMtLjI0Mi45ODUtMS4zMDYgMS42NTItMi4wNjQuNzMtLjgyLjg1LS45MDQuNTQ3LS40MzFoMS4wMzNsLjc2IDEuMTI5LS4zNCAxLjE2Ni0xLjA2NCAxLjM0Ny0uODgxIDEuMTQyLTEuMjY0IDEuNy0uNzkgMS4zNi4wNzMuMTEuMTg4LS4wMiAyLjg1Ni0uNjA2IDEuNTQzLS4yOCAxLjg0MS0uMzE1LjgzMy4zODguMDkxLjM5NS0uMzI4LjgwNy0xLjk2OS40ODYtMi4zMDkuNDYyLTMuNDM5LjgxMy0uMDQyLjAzLjA0OS4wNjEgMS41NDkuMTQ2LjY2Mi4wMzZoMS42MjJsMy4wMi4yMjUuNzkuNTIyLjQ3NC42MzgtLjA3OS40ODUtMS4yMTUuNjItMS42NC0uMzg5LTMuODI5LS45MS0xLjMxMi0uMzI5aC0uMTgydi4xMWwxLjA5MyAxLjA2OCAyLjAwNiAxLjgxIDIuNTA5IDIuMzMuMTI3LjU3OC0uMzIyLjQ1NS0uMzQtLjA0OS0yLjIwNS0xLjY1Ny0uODUxLS43NDctMS45MjYtMS42MmgtLjEyOHYuMTdsLjQ0NC42NDkgMi4zNDUgMy41MjEuMTIyIDEuMDgtLjE3LjM1My0uNjA4LjIxMy0uNjY4LS4xMjItMS4zNzQtMS45MjUtMS40MTUtMi4xNjctMS4xNDMtMS45NDMtLjE0LjA4LS42NzQgNy4yNTQtLjMxNi4zNy0uNzI5LjI4LS42MDctLjQ2MS0uMzIyLS43NDcuMzIyLTEuNDc2LjM4OS0xLjkyNC4zMTUtMS41My4yODYtMS45LjE3LS42MzItLjAxMi0uMDQyLS4xNC4wMTgtMS40MzQgMS45NjctMi4xOCAyLjk0NS0xLjcyNiAxLjg0NS0uNDE0LjE2NC0uNzE3LS4zNy4wNjctLjY2Mi40MDEtLjU4OSAyLjM4OC0zLjAzNiAxLjQ0LTEuODgyLjkzLTEuMDg2LS4wMDYtLjE1OGgtLjA1NUw0LjEzMiAxOC41NmwtMS4xMy4xNDYtLjQ4Ny0uNDU2LjA2MS0uNzQ2LjIzMS0uMjQzIDEuOTA4LTEuMzEyLS4wMDYuMDA2eiIvPjwvc3ZnPg%3D%3D)](https://claude.com/product/claude-code)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![version](https://img.shields.io/github/v/release/faetschi/tbound?label=version&color=orange)](https://github.com/faetschi/tbound/releases/latest)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](package.json)
[![Node version](https://img.shields.io/node/v/tbound?logo=nodedotjs&logoColor=white)](package.json)
[![Linux and WSL2](https://img.shields.io/badge/Linux%20%26%20WSL2-555?logo=linux&logoColor=white)](#quick-install)

**tbound is a governance extension for [Pi](https://github.com/earendil-works/pi).** The model works on a sandboxed copy of your project. Safe changes reach your project after every agent run. Changes to files that act later (CI config, git hooks, `package.json`, agent instruction files) wait for your review.

> [!WARNING]
> tbound is a prototype, not a finished security product. Do not rely on it to protect anything you cannot afford to lose. See [Known limits](#known-limits).

[Install](#installation-and-usage) · [First steps](#first-steps) · [Commands](#commands) · [Configuration](#configuration) · [Known limits](#known-limits) · [Docs](#further-documentation)

## How governance works

A minimal agent like Pi has four tools: `read`, `write`, `edit` and `bash`. Through the shell, the model can read secrets, delete folders or send data away. `/tbound on` takes over all four and puts one deterministic enforcement point in front of the shell.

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

For Linux and Windows with WSL2, on Ubuntu or Debian. On Windows, first run `wsl --install` in PowerShell, then open Ubuntu.

**1. Install** tbound and everything it needs. It asks for your password:

```bash
curl -fsSL https://raw.githubusercontent.com/faetschi/tbound/main/install.sh | bash
```

**2. Start** it in a new test folder:

```bash
mkdir -p ~/tbound-test && cd ~/tbound-test && tbound
```

**3. Turn it on** with the [first steps](#first-steps).

- **Update:** run step 1 again. Your own Node and Pi are not replaced.
- **Already use Pi?** It loads tbound too, but off. Start with `tbound`, which runs the tested Pi version.
- **WSL2:** keep your project inside the WSL file system, not under `/mnt/c`. The script hides your Windows files from the agent.
- **Details:** [what the script installs](install.sh).

<details>
<summary>Uninstall</summary>

```bash
tbound remove npm:tbound
sudo rm -rf /usr/local/lib/tbound /usr/local/bin/tbound /etc/apparmor.d/tbound-bwrap
```

</details>

#### Ubuntu 24.04 or newer

If `/tbound on` fails with `bwrap: … Operation not permitted` or `apply-seccomp: … Permission denied`, the Quick Install fixes it: run it, then start with `tbound`. Installed by hand? [Follow these steps](docs/manual-install.md#ubuntu-2404-or-newer).

### Other ways to install

| Your system | Install |
|---|---|
| **Windows** | [Quick Install](#quick-install) in WSL2, or [With Docker](#with-docker) |
| **Linux** | [Quick Install](#quick-install), or [by hand](docs/manual-install.md) |
| **macOS** (not tested yet) | [By hand](docs/manual-install.md) |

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
