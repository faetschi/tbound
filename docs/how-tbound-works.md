# How tbound works

The model's tools are pointed at a copy:

```text
model ── bash, read, write, edit ──> copy of your project
```

tbound registers its own tools under the same names as Pi's, so Pi calls those instead. The model still sees a normal `bash`.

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

- **Rules.** Text patterns on the command. A denied command returns the reason to the model ([details below](#what-the-model-gets-back)). They are easy to get around, so they are only quick feedback. The sandbox and the gate are the protection.
- **Sandbox.** It cannot read your home folder or the real project. Other folders on your machine stay readable. It can write only to the copy and a temp folder. By default it has no network. Your environment variables and API keys are not passed in, but files in your project are copied and readable, including `.env`.
- **Gate.** It holds back risky files, newly executable files, deletions, and files you also edited. Risky files include lockfiles, `package.json`, CI files and agent instruction files. It never publishes `.git` changes or symlinks. Other changes are applied. If the agent renames a file, the new one is applied and the old one stays until you approve its deletion. The thesis runs apply deletions too.

## What the model gets back

```mermaid
sequenceDiagram
    participant M as Model in Pi
    participant T as tbound
    participant S as Sandbox on the copy
    M->>T: bash command
    alt a text rule matches
        T-->>M: "tbound denied this command." + the rule's reason
    else the classifier denies (only if switched on)
        T-->>M: "tbound denied this command." + one fixed sentence
    else allowed
        T->>S: run the command
        S-->>M: the command's output
    end
    Note over M,T: The model reads the result and chooses its next step.<br/>Every new command is checked again.
    Note over T,S: After the run, the gate applies or holds the changes.<br/>The model gets no message about it.
```

- **A denied command does not run.** The model gets one line as the result of its `bash` call: `tbound denied this command.` plus the `reason` of the rule. Like every tool result, the line stays in the conversation, so the model still sees it when it tries again. tbound does not limit retries.
- **The reason says what is not allowed. It gives no hint at another way.** In one study, a single hint sentence in a denial led seven of nine low-cost models around the block ([Lian et al., 2026](https://arxiv.org/abs/2611.37500), a preprint). In another, the violated rule plus a hint lowered repeated blocked calls, but did not raise task success significantly ([LeanGuard, 2026](https://arxiv.org/abs/2611.02332), a preprint). So tbound returns the rule and no hint. Keep this in mind when you write your own rules.
- **The classifier returns only a score**, so its denials use a fixed sentence: `It appears to break the policy of this session.` Without a clear answer it is: `It could not be checked against the policy of this session.` No AI model writes text that the agent reads.
- **The sandbox and the gate send no message of their own.** If the sandbox blocks a file or a connection, the model sees only the command's own error, such as `Permission denied`. The gate works after the run and reports to you, not to the model.
- **The rule's id, the classifier's score and error details** go to the log and to the card in your chat, not to the model.
- **One note at the start.** In normal use, a short note in the system prompt tells the model that it works on a copy, that the network is off and that some files are held back (`promptNote` in the settings). Check mode and the thesis presets add no note.

## Why the model cannot skip it

Checking a command is not enough. An allowed command would still run in your real project, and a harmless-looking one can delete files. So tbound also changes where the command runs.

- Only the tools tbound governs are active. If another tool appears or is called, tbound stops and publishes nothing.
- If tbound or the sandbox cannot start, the tools are refused. They never run unprotected by surprise.

This assumes you trust Pi and tbound itself, which run in the same process. It does not apply to check mode.

## Using it in Pi

Install tbound as described in the [README](../README.md#installation-and-usage). The sandbox needs Linux or macOS (macOS is not tested yet). On Windows, use Docker or WSL2.

Pi starts normally, with tbound loaded but off.

| Command | What it does |
| --- | --- |
| `/tbound on` | Copies the project and governs the tools |
| (chat as usual) | The footer counts run, denied, published and held. Cards in the chat explain each |
| `/tbound` | Shows status, held files and log location |
| `/tbound review` | Shows each held file's diff on one screen: apply (`a`), discard (`d`) or decide later |
| `/tbound config` | Settings menu, effective at the next `on` |
| `/new`, `/reload`, `/resume`, `/fork` | tbound stays on, with the same copy and held changes. If it was off, `/new`, `/reload` and `/fork` keep it off |
| `Esc` | Stops the run. Its changes are published after the next finished run or by `/tbound off`. If you quit Pi first, or during a run, they stay in the copy, and the terminal names them |
| `/tbound off` | Publishes a last time and gives Pi its own tools back |
| `!command` | Your own command goes through the same rules and sandbox |

## What `main` has <TODO add release tag>

| Method | What it does | When it acts |
| --- | --- | --- |
| Fixed tool list | Only `bash`, `read`, `write`, `edit` are active, and each must be tbound's own | At `/tbound on`, checked again before each run and tool call |
| Text rules | Deny commands that match 4 patterns: network tools, starting a web server, secret files in your home folder, files that act later. You can add rules or switch some off with `/tbound config`. A setting can allow all commands instead | Before a `bash` command |
| Project copy and clean environment | The model works on a copy, and your keys are not passed in | The whole session |
| OS sandbox | Limits reading, writing and network, plus run time and output size | While a command runs |
| Publish gate and review | Decides what reaches your project. You decide on held files | After each agent run, or only at the end |
| Classifier (off by default) | A small AI model judges each command against the written rules | Before a `bash` command |

The text rules look at what a command **says**. The sandbox and the gate limit what it **does**, so they still apply when a rule is fooled.

Pi lets the extension that loaded first own a tool name. If another extension owns `bash`, `read`, `write` or `edit`, tbound blocks the next call and publishes nothing. `/tbound on` then refuses to start. To use both, load tbound first. The other extension's own tool names stay switched off while tbound is on. Otherwise remove the other extension, or run `/tbound off`.

Also included:

- JSON settings and presets (the thesis setups, one for SWE-bench)
- A JSONL log of `bash` commands
- Docker setups for daily use and for the lab
- A lab that runs test cases in throwaway containers, for the thesis

## Known limits

- **Apply** on a file that you and the agent both changed overwrites your edit. There is no merge.
- `read`, `write` and `edit` are not logged and not checked by the text rules.
- The copy includes `.env` files, so the model can read them.
- Symlinks, special files, empty folders, `node_modules`, `.venv`, `venv` and git changes made by the agent (commits, branches, tags) are dropped. A card, `/tbound` and `/tbound off` say so. Not reported: changes inside a `node_modules`, `.venv` or `venv` your project already has, changes to `.git/config` or git hooks, repos inside your project, and repos that use git's `reftable` format.
- After `/tbound off`, you can no longer review held changes in Pi, so it asks first, after it published the allowed changes. Quitting Pi does not ask: it prints which changes were not applied. Copies of the held files and a `changes.patch` stay in the log folder, inside your system's temp folder.
- The gate looks at paths and file types, not at content. Harmful code in an ordinary source file is applied.
- Other extensions run inside Pi with your rights. tbound catches one that takes over its tool names, not one that runs programs on its own or handles your `!` commands first. Only load extensions you trust. A name conflict after `/reload` has not been tested.
- If Pi is killed, or you quit it during or after a stopped run, the copy stays in the session folder. Only your user can read it. The next `/tbound on` names it, and you delete it.
- The default text rules read the text inside a heredoc as commands. Writing a document with a line that starts with `curl` through the shell is denied.

## Optional checks

These are off by default. You turn them on in `~/.pi/agent/tbound.json` or with a preset.

- **Classifier** (`"decider": "classifier"`). A small AI model (Nemotron 3.5 Decision 8B) scores each command against the written rules. A score of 0.5 or higher is denied. So is a command it cannot check. The threshold is not tuned yet. It needs `OPENROUTER_API_KEY`, and **each command is sent to OpenRouter**.
- **Rules plus classifier** (`"decider": "composite"`). The text rules run first. The classifier only sees commands they allow.
- **Check mode** (`"mode": "check"`). Commands are only checked and then run in your real project, with no sandbox and no review. The thesis uses it to measure the text rules and the classifier on their own.

The thesis presets also use file rules. Instead of only matching text, they work out which files a command writes. A program that writes files by itself still gets past this.

## What is still planned


The thesis lists these as **future work**, so none is promised:

- An AI or human code review at the gate, for harmful changes in ordinary source files
- A classifier or assistant that helps you review held files
- Allowing package installs through an approved registry or local mirror
- A governed "publish and push" step
- Finer rules such as "edit but not delete"
- Stronger isolation, for example a small virtual machine