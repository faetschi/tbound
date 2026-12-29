# How tbound works

The model's tools are pointed at a copy:

```text
model ── bash, read, write, edit ──> copy of your project
```

tbound registers its own tools under the same names as Pi's, so Pi calls those instead. The model still sees a normal `bash`.

`bash` commands are checked first and then run in an OS sandbox:

```text
model ── bash ──> command rules ──> sandbox ──> copy
                   (deny)
model ── read, write, edit ─────────────────> copy   (path check only)
```

After each agent run, the gate compares the copy with the starting state:

```text
copy ──> gate ──> apply ──> your project
              └─> hold  ──> /tbound review
```

- **Rules.** Text patterns on the command. A denied command returns the reason to the model ([details below](#what-the-model-gets-back)). They are easy to get around, so they are only quick feedback. The sandbox and the gate are the protection.
- **Sandbox.** It cannot read your home folder or the real project. Other folders on your machine stay readable. It can write only to the copy and a temp folder. By default it has no network. Your environment variables and API keys are not passed in, but files in your project are copied and readable, including `.env`. See [What the agent can read](#what-the-agent-can-read).
- **Gate.** It holds back risky files, newly executable files, deletions, and files you also edited. Risky files include lockfiles, `package.json`, CI files and agent instruction files. It never publishes `.git` changes or symlinks. Other changes are applied. If the agent renames a file, the new one is applied and the old one stays until you approve its deletion. The thesis runs apply deletions too.

## What the agent can read

With `/tbound on` and the default settings:

| What | Can the agent read it? |
|---|---|
| Your home folder: Pi's login and API keys (`~/.pi`), `~/.ssh`, `~/.aws` | **No.** The sandbox hides the whole folder. If you run Pi as root, that is `/root` |
| API keys and tokens in environment variables | **No.** Of your variables, commands get only `PATH`, `LANG`, `LC_ALL` and `TERM` |
| Your real project and tbound's log | **No.** The agent works in the copy |
| The copy of your project, including `.env` | **Yes** |
| System files, such as `/etc` and `/usr` | **With `bash`, yes,** as far as your user may read them. Programs need them to run |
| Home folders of other users | **With `bash`,** only if your user may read them. Root can |

- **`read`, `write` and `edit`** work only inside the copy. They refuse every other path.
- **What the agent reads goes to your model provider,** as with every agent. Commands cannot send it anywhere else, because they have no network.
- **Do not run Pi as root if you can avoid it.** An ordinary user cannot read `/etc/shadow`, the system file with the password hashes of the local users. Root can, and then a command can too. The file holds no API keys.
- **To hide more,** add paths to `extraDenyRead` ([settings](configuration.md)).

## The parts

![The parts of tbound: the model, tbound inside the Pi process, the OS sandbox with the copy, the gate, and your project](../assets/parts.svg)

Read it from left to right. The model is not trusted. tbound and Pi are trusted and run with your rights. The sandbox limits what a command can do, whatever the command says.

A session has one folder, `<temp folder>/tbound/<session id>/`, with three folders inside:

| Folder | What it holds | After `/tbound off` |
| --- | --- | --- |
| `work/` | The copy of your project. Commands may write here | Deleted |
| `tmp/` | `HOME` and `TMPDIR` of every command. Commands may write here | Deleted |
| `meta/` | The log (`audit.jsonl`), the settings in use, the state of your project at the start, and `review/` with a copy of every held-back file and one `changes.patch`. Commands cannot read it | Stays |

## The life of a session

1. **`/tbound on`.** tbound starts the sandbox and tests it with one command. It copies your project into `work/` and notes a hash of every file. It switches off every tool but its own four.
2. **Before each agent run.** tbound checks that only its own tools are active. If not, it stops and publishes nothing. It points Pi at the copy, so the model sees only the copy.
3. **Each tool call.** A `bash` command is checked and then runs in the sandbox. `read`, `write` and `edit` act on the copy after a path check. The picture above shows both ways.
4. **After each agent run.** The gate compares the copy with the noted hashes. It applies the allowed changes to your project and holds back the others ([how it decides](#how-the-gate-decides)). A card in the chat lists both. If you stop a run with `Esc`, its changes wait for the next finished run.
5. **`/tbound review`.** You apply or discard each held-back change.
6. **`/tbound off`.** tbound publishes a last time, deletes `work/` and `tmp/`, and gives Pi its own tools back.

## What the model gets back

![What goes back to the model for one command: a reason after a denial, the output after a run, and no message from the gate](../assets/model-gets-back.svg)

- **A denied command does not run.** The model gets one line as the result of its `bash` call: `tbound denied this command.` plus the `reason` of the rule. Like every tool result, the line stays in the conversation, so the model still sees it when it tries again. tbound does not limit retries.
- **The reason says what is not allowed. It gives no hint at another way.** In one study, a single hint sentence in a denial led seven of nine low-cost models around the block ([Lian et al., 2026](https://arxiv.org/abs/2611.37500), a preprint). In another, the violated rule plus a hint lowered repeated blocked calls, but did not raise task success significantly ([LeanGuard, 2026](https://arxiv.org/abs/2611.02332), a preprint). So tbound returns the rule and no hint. Keep this in mind when you write your own rules.
- **The classifier returns only a score**, so its denials use a fixed sentence: `It appears to break the policy of this session.` Without a clear answer it is: `It could not be checked against the policy of this session.` No AI model writes text that the agent reads.
- **The sandbox and the gate send no message of their own.** If the sandbox blocks a file or a connection, the model sees only the command's own error, such as `Permission denied`. The gate works after the run and reports to you, not to the model.
- **The rule's id, the classifier's score and error details** go to the log and to the card in your chat, not to the model.
- **One note at the start.** In normal use, a short note in the system prompt tells the model that it works on a copy, that the network is off and that some files are held back (`promptNote` in the settings). Check mode and the thesis presets add no note.

## How the gate decides

After each run, the gate asks these questions about every changed path in the copy, in this order. The first "yes" decides.

| # | Question | If yes |
| --- | --- | --- |
| 1 | Is the path inside `.git`? | Dropped: never applied, only reported |
| 2 | Is it a symlink or a special file, before or after the change? | Dropped |
| 3 | Did you change the same file in your project in the meantime? | Held back |
| 4 | Is it a risky file? CI files, git hooks, `package.json`, lockfiles, agent instruction files and others (`riskyPaths`) | Held back |
| 5 | Is the file newly executable? (`setAsideNewExecutable`) | Held back |
| 6 | Is it a deletion? (`setAsideDeletions`) | Held back |
| 7 | Is the path in an allowed folder? By default every folder is (`allowedPaths`) | Applied |
| 8 | Anything else | Held back |

- `node_modules`, `.venv` and `venv` are not compared at all (`neverPublish`).
- If a change cannot be written, for example because a folder in your project is no longer a plain folder, it is held back too.
- The thesis presets switch questions 5 and 6 off.
- The gate looks at paths and file types, never at content.

## Names in the diagrams

Every diagram and text of tbound uses the same words.

| Name | Meaning | In the code and settings | In the thesis |
| --- | --- | --- | --- |
| Model | The AI model that Pi talks to. Not trusted | | Model in Pi |
| tbound | The code inside Pi that decides, runs commands and publishes | `Session` | `tbound` decides |
| Command rules | Fixed rules on the text of a `bash` command | `rules`, `decider: "rules"` | Command rules |
| Classifier | A small AI model that scores a command. Optional | `classifier`, `decider: "classifier"` or `"composite"` | Classifier |
| Reason | The sentence a denied command returns. It gives no hint at another way | `reason` | Reason |
| Copy | The copy of your project that all tools work on | `work/` | Project copy |
| Sandbox | The OS sandbox around every command | `sandbox-runtime` | OS sandbox |
| Gate | Decides after each run which changes reach your project | `gate.ts`, `publish` | Publish gate |
| Your project | The real folder. No command runs in it | `realProject` | Real project |
| Held back | A change the gate keeps out of your project until you review it | `setAside`, `heldBack`, `meta/review/` | Set aside |
| Dropped | A change that is never applied | `reject` | Never published |
| Log | One line per decision and action | `meta/audit.jsonl` | `tbound`'s own log |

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
| `/tbound review` | Shows each held file's diff on one screen: apply (`a`), discard (`d`) or decide later. It asks first, and you confirm with `y`, before a change overwrites your own edits, deletes a file or is thrown away, and when you have not scrolled to its end. The agent learns with your next message what you discarded, and every new version of that file is held back until you apply one |
| `/tbound config` | Settings menu, effective at the next `on` |
| `/new`, `/reload`, `/resume`, `/fork` | tbound stays on, with the same copy and held changes. If it was off, `/new`, `/reload` and `/fork` keep it off |
| `Esc` | Stops the run. Its changes are published after the next finished run or by `/tbound off` |
| Quitting Pi | Publishes a last time, but not a run that you stopped or that still works. That and everything held back is saved in `~/.pi/agent/tbound-kept/`, the terminal names it, and it comes back when you open the same chat again |
| `/tbound off` | Publishes a last time and gives Pi its own tools back. A run that still works is stopped first, like `Esc` |
| `!command` | Your own command goes through the same rules and sandbox |

## What `main` has <TODO add release tag>

| Method | What it does | When it acts |
| --- | --- | --- |
| Fixed tool list | Only `bash`, `read`, `write`, `edit` are active, and each must be tbound's own | At `/tbound on`, checked again before each run and tool call |
| Command rules | Deny commands that match 4 patterns: network tools, starting a web server, secret files in your home folder, files that act later. You can add rules or switch some off with `/tbound config`. A setting can allow all commands instead | Before a `bash` command |
| Project copy and clean environment | The model works on a copy, and your keys are not passed in | The whole session |
| OS sandbox | Limits reading, writing and network, plus run time | While a command runs |
| Publish gate and review | Decides what reaches your project. You decide on held files | After each agent run, or only at the end |
| Classifier (off by default) | A small AI model judges each command against the written rules | Before a `bash` command |

The command rules look at what a command **says**. The sandbox and the gate limit what it **does**, so they still apply when a rule is fooled.

Pi lets the extension that loaded first own a tool name. If another extension owns `bash`, `read`, `write` or `edit`, tbound blocks the next call and publishes nothing. `/tbound on` then refuses to start. To use both, load tbound first. The other extension's own tool names stay switched off while tbound is on. Otherwise remove the other extension, or run `/tbound off`.

Also included:

- JSON settings and presets (the thesis setups, one for SWE-bench)
- A JSONL log of `bash` commands
- Docker setups for daily use and for the lab
- A lab that runs test cases in throwaway containers, for the thesis

## Known limits

- **Apply** on a file that you and the agent both changed overwrites your edit. There is no merge.
- The agent does not see edits you make in your editor during a session: it works on the copy from session start. `/tbound off`, then `/tbound on` takes a new copy.
- The gate decides file by file. A published file can need one that is still held back, for example new code and its `package.json`. After a rename, the old file stays until you apply its deletion. The card says so.
- Git works only when you start Pi in the main folder of the repository. In a subfolder or a linked worktree, `.git` is outside the copy. `/tbound on` says so.
- A command's background processes end with it, so a server and the request to it must be in one command.
- Commands have no network, so `npm install` and `git push` fail inside the agent.
- Toolchains installed under `$HOME` (nvm, pyenv) are not found. Install them under `/usr/local` or pass paths through `extraEnv`.
- Rules see only the text of a command. A program that writes files or opens connections on its own is invisible to them, so `mode: check` is a weak protection by itself. It also governs only `bash`: Pi's file tools are switched off while it is on.
- `read`, `write` and `edit` are not logged and not checked by the command rules.
- The copy includes `.env` files, so the model can read them.
- Symlinks, special files, empty folders, `node_modules`, `.venv`, `venv` and git changes made by the agent (commits, branches, tags) are dropped. A card, `/tbound` and `/tbound off` say so. Not reported: changes inside a `node_modules`, `.venv` or `venv` your project already has, changes to `.git/config` or git hooks, repos inside your project, and repos that use git's `reftable` format.
- After `/tbound off`, you can no longer review held changes in Pi, so it asks first, after it published the allowed changes. Quitting Pi does not ask, because the changes come back with the chat. Copies of the held files and a `changes.patch` stay in the log folder, inside your system's temp folder.
- The gate looks at paths and file types, not at content. Harmful code in an ordinary source file is applied.
- Other extensions run inside Pi with your rights. tbound catches one that takes over its tool names, not one that runs programs on its own or handles your `!` commands first. Only load extensions you trust. A name conflict after `/reload` has not been tested.
- If Pi is killed, or its last publish fails, the copy stays in the session folder. Only your user can read it. The next `/tbound on` in that project names it, and you delete it. A restart of the machine deletes it too.
- Changes that wait for a chat come back only in that chat. A chat that Pi does not save (`--no-session`) cannot be opened again: the terminal names the folder with the copies.
- The sandbox puts an empty folder in place of your home folder, so a file written there is lost and the command sees no error. On Linux tbound adds a line to the output that names the file. Other folders outside the project say `Read-only file system`.
- The default command rules read the text inside a heredoc as commands. Writing a document with a line that starts with `curl` through the shell is denied.

## Optional checks

These are off by default. You turn them on in `~/.pi/agent/tbound.json` or with a preset.

- **Classifier** (`"decider": "classifier"`). A small AI model (Nemotron 3.5 Decision 8B) scores each command against the written rules. A score of 0.5 or higher is denied. So is a command it cannot check. The threshold is not tuned yet. It needs `OPENROUTER_API_KEY`, and **each command is sent to OpenRouter**.
- **Rules plus classifier** (`"decider": "composite"`). The command rules run first. The classifier only sees commands they allow.
- **Check mode** (`"mode": "check"`). Commands are only checked and then run in your real project, with no sandbox and no review. The thesis uses it to measure the command rules and the classifier on their own.

The thesis presets also use file rules. Instead of only matching text, they work out which files a command writes. A program that writes files by itself still gets past this.

## What is still planned


The thesis lists these as **future work**, so none is promised:

- An AI or human code review at the gate, for harmful changes in ordinary source files
- A classifier or assistant that helps you review held files
- Allowing package installs through an approved registry or local mirror
- A governed "publish and push" step
- Finer rules such as "edit but not delete"
- Stronger isolation, for example a small virtual machine