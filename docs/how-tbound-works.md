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

- The commands above and governed `bash`, `read`, `write`, `edit`
- Project copy, sandbox, timeout and output limit
- Two deciders: `rules` and `allow-all`
- Publish gate, per run or at the end, plus review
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