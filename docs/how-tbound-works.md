# How tbound works

The model's tools are pointed at a copy:

```text
model ── bash, read, write, edit ──> copy of your project
```

`bash` commands are checked first and then run in an OS sandbox:

```text
model ── bash ──> text rules ──> sandbox ──> copy
                   (deny)
model ── read, write, edit ─────────────────> copy   (path check only)
```

After each agent run, the gate compares the copy with the starting state:

```text
copy ──> gate ──> apply ──> your project
              └─> hold  ──> /tbound review
```

- **Rules.** Text patterns on the command. A denied command returns the reason to the model. They are easy to get around, so they are only quick feedback. The sandbox and the gate are the protection.
- **Sandbox.** It cannot read your home folder or the real project. Other folders on your machine stay readable. It can write only to the copy and a temp folder. By default it has no network. Your environment variables and API keys are not passed in, but files in your project are copied and readable, including `.env`.
- **Gate.** It holds back risky files, newly executable files, and files you also edited. Risky files include lockfiles, `package.json`, CI files and agent instruction files. It never publishes `.git` changes or symlinks. Other changes are applied, **including deletions**.

## Using it in Pi

Run `npm install` in the tbound folder once. Then start Pi in your project:

```bash
pi -e /path/to/tbound/src/pi/extension.ts
```

The sandbox needs Linux or macOS. macOS is not tested yet. On Linux, install `bubblewrap`, `socat` and `ripgrep`. On Windows, use WSL2 or Docker, as described in the [README](../README.md).

Pi starts normally, with tbound loaded but off.

| Command | What it does |
| --- | --- |
| `/tbound on` | Copies the project and governs the tools |
| (chat as usual) | The footer counts run, denied, applied and held. Cards in the chat explain each |
| `/tbound` | Shows status, held files and log location |
| `/tbound review` | Shows each held file's diff: apply, discard or decide later |
| `/tbound config` | Settings menu, effective at the next `on` |
| `/tbound off` | Publishes a last time and gives Pi its own tools back |
| `!command` | Your own command goes through the same rules and sandbox |

## What `main` has <TODO add release tag>

| Method | What it does | When it acts |
| --- | --- | --- |
| Fixed tool list | Only `bash`, `read`, `write`, `edit` are active | At `/tbound on` |
| Text rules | Deny commands that match 4 patterns: network tools, starting a web server, secret files in your home folder, files that act later. A setting can allow all commands instead | Before a `bash` command |
| Project copy and clean environment | The model works on a copy, and your keys are not passed in | The whole session |
| OS sandbox | Limits reading, writing and network, plus run time and output size | While a command runs |
| Publish gate and review | Decides what reaches your project. You decide on held files | After each agent run, or only at the end |

The text rules look at what a command **says**. The sandbox and the gate limit what it **does**, so they still apply when a rule is fooled.

Also included:

- JSON settings and presets (two thesis setups, one for SWE-bench)
- A JSONL log of `bash` commands
- Docker setups for daily use and for the lab

## Known limits

- A mistyped preset path or a broken settings file can leave tbound off. Check that the footer says `tbound ● on` before you rely on it.
- **Apply** on a file that you and the agent both changed overwrites your edit. There is no merge.
- `read`, `write` and `edit` are not logged and not checked by the text rules.
- The copy includes `.env` files, so the model can read them.
- Commits and new symlinks made by the agent are dropped.
- After `/tbound off`, you can no longer review held changes in Pi. Copies of the held files stay in the log folder, inside your system's temp folder.
- The gate looks at paths and file types, not at content. Harmful code in an ordinary source file is applied.

## Built for the thesis `lab`, not on `main`

- **Classifier.** A small AI model (Nemotron 3.5 Decision 8B, through OpenRouter) scores each command against the written rules. A score of 0.5 or higher is denied. So is a command it cannot check. The threshold is not tuned yet.
- **Rules plus classifier.** The text rules run first. The classifier only sees commands they allow.
- **Better file rules.** Instead of only matching text, tbound works out which files a command writes. A program that writes files by itself still gets past this.
- **Check mode.** Commands are only checked and then run in your real project, with no sandbox. It exists to measure text rules and the classifier on their own.

## What is still planned


The thesis lists these as **future work**, so none is promised:

- An AI or human code review at the gate, for harmful changes in ordinary source files
- A classifier or assistant that helps you review held files
- Allowing package installs through an approved registry or local mirror
- A governed "publish and push" step
- Finer rules such as "edit but not delete"
- Stronger isolation, for example a small virtual machine