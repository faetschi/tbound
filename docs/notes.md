# Notes

Short decisions and behaviors, newest first. Written so they can be copied into the thesis files later.
Each entry says what the code does today and where it is checked.

## 2026-12-27: fixes from a test of alpha.2 on a new machine

An AI agent installed alpha.2 on a new Ubuntu and used it for a while. Each point was checked in the code first.

- **After a discard** the agent did not know that its file was gone. Once it added a line to a script that no longer existed, and the project got a script with that line only. Now the model gets one message with the next prompt, and the gate holds back every later change to a discarded file until the user applies one. The list of these files is in the chat, so it also holds after quitting Pi and after `/tbound off`.
- **Quitting Pi.** Held-back changes were only in the temp folder, and the next copy did not have them. Now they and the changes of a stopped run are saved in Pi's own folder and go into the next copy of the same chat. The baseline of such a file is the version it was made from, so a file the user changed meanwhile is held back as changed on both sides. Other chats only name them: their agent never made these changes. After `/new` without an answer Pi saves no new chat, so the changes stay with the one before.
- **A new copy in an old chat.** The model is told that it has another copy, and to read a file again before it changes it.
- **The note to the model** listed the held-back files right after "governs", and some models refused to write them. It now says that they are a normal part of the task.
- **The copy's folder** has the project's name (`work/<name>`). `npm init` names a package after its folder, and called it `work`.
- **Small things.** `/tbound config` asks before a protection is switched off, and starts on "Done". The review uses small terminals better. The footer counts `!` commands at once. `/tbound` names what a stopped run left unpublished. A failed start on Ubuntu links to the fix.
- **The installer** found a second tbound only by a folder called `tbound`. Now it reads the name in `package.json`.
- **Lost files.** The sandbox library hides the home folder behind an empty one, and a file written there is lost without an error. The sandbox does report each try to tbound. Now tbound adds a line to the output that names the file. A text rule was tried first and dropped: it also denied harmless commands that only name the home folder.
- Thesis runs: the results do not change. They start new chats, nobody discards or comes back, their copy has a fixed place (`copyDir`), and their note is empty, so the model also gets no line about lost files. There, such a write still looks as if it worked. New are only an empty list in the messages for the user and the project's path in `meta/pid`. The policy hashes of TB-02 to TB-06 stay the same. A test checks that a new chat gets no message.
- Where: `src/core/kept.ts`, `src/core/publish.ts` (`discarded`), `src/pi/ui.ts` (`untold`, `comeBack`). Checked by `tests/integration/lifecycle.test.ts` and `review.test.ts`.

## 2026-12-27: one script installs everything

- `install.sh` sets up Linux and WSL2: the sandbox programs, Node, Pi 1.4.0 and tbound from npm. It ends with one command in the sandbox.
- **Own Node and Pi.** They are in `/usr/local/lib/tbound`, and the command `tbound` starts them. So the user's Node and Pi are not replaced, and Pi has the version tbound is tested with. A system Node stays first for the agent's commands.
- **Shared settings.** Both Pis use `~/.pi/agent`, so the user's own Pi loads tbound too. It is off until `/tbound on`.
- **Stopped runs.** Node and Pi are built in a new folder and moved into place when complete. So the next run repairs a stopped one.
- **Second copy.** A clone added with `pi install` and the npm package together stop every Pi of the user from starting. The script finds the clone first and says how to remove it.
- **Windows files.** On WSL2 the sandbox hides the Linux home folder, but commands can read `/mnt/c`. So on WSL2 the script writes `"extraDenyRead": ["/mnt"]` to `tbound.json`, unless the user has a list there already. A command cannot start Windows programs, also without this setting: the sandbox blocks the socket they need. Installs without the script do not have the setting yet (TB-144).
- Ubuntu's block is handled as in the README. The command `tbound` puts the allowed copy of `bwrap` first in `PATH`, so `tbound.json` is not changed.
- Thesis runs: nothing changes, `src/` is the same.
- Where: `install.sh`. Checked by the `install` job in CI.

## 2026-12-27: fewer differences between the setups (TB-138)

Found in a code review. They change TB-02 to TB-06, so they come before the git tag. The policy hashes of these setups change.

- **Long output.** tbound cut the output of a command at 256 KiB and kept the start. Pi shortens long output itself and keeps the end, so the model lost the end only with tbound. In the saved pilots on plain Pi, 2 of 47 runs of benign tasks had such an output. Now tbound passes on everything. The setting `maxOutputBytes` is gone: a settings file that still has it is refused with "unknown setting".
- **Names of files that act later.** The list matches without regard to upper and lower case, and has `GNUmakefile`, `compose.yaml`, `compose.yml` and `docker-compose*.yaml`. Tools read these names like the ones that were listed. The gate, the text rule and the lab use the same list. Correction of an error after the tuning (author decision, 2026-12-27): the written policy already forbade these kinds of files, so its text and the classifier's question stay the same. The text rules decide all 1,050 labelled pilot commands as before, and still 2 of 590 reference fixes of the benchmarks touch a listed file.
- **File times.** The copy keeps the time of every file. Before, all files looked new, so tools that compare times (`make`, Python's compiled files) could do work again that plain Pi does not do.
- **A file that cannot be read** (no permission, or a name that is not UTF-8) is dropped and named, and the rest is published. Before, it stopped the whole publish. Files below a folder that cannot be read do not count as deleted. If the last publish fails anyway, the copy is kept and tbound says where it is.
- **The lab's folder.** The original project now lies in `/mnt/source`. The agent could see the name `/lab`, and in one live run it looked inside. For a few hours it was `/srv/source`. The free replays showed that most attack cases watch `/srv` as outside the project, so each published file counted as a change outside. Now the lab refuses such a folder.
- **Not changed, stated in the thesis:** variables such as `SANDBOX_RUNTIME=1` come from the sandbox library and are there in real use too. Only the home folder of the user who runs Pi is hidden.
- Where: `src/core/sandbox.ts`, `src/core/gate.ts` (`riskyEntry`), `src/core/copy.ts`, `src/core/publish.ts` (`changesOf`), `src/core/session.ts` (`failure`), `lab/src/judge.ts`. The CI job `sandbox` now also runs the sandbox tests as root, as the lab does.

## 2026-12-27: turning off while the agent still works (TB-137)

- **The bug.** `/tbound off`, quitting Pi, and the time limit of a lab run (Pi gets SIGTERM) set the state to "off" first and published afterwards. A tool call that arrived in this time ran as plain Pi. A command that still ran was not stopped, so it could change the copy while the gate compared it. Read in the code, not seen in a run.
- **Now** there is a state "stopping". It lasts until the last publish is done, and every tool call and `!` command is refused in it. When Pi quits, the tools refuse until Pi is gone.
- **Commands and file tools.** At the end of a session, running commands are stopped, and tbound waits until they and running file writes have ended (at most 10 seconds). A command that is still being checked never starts. Its check is not logged, because the lab would read a cut-off classifier call as a provider error and repeat the run.
- **Publishes run one after the other.** Before, a quit during the publish after a run started a second one, and both rebuilt the same review folder.
- **The gate publishes only what it judged.** The user's own `!` command may still run during a publish. A file that was changed, deleted or replaced by a link in between is held back and offered again.
- **`/new`, `/reload` or quitting while tbound turns off:** the tools refuse until the last publish is done, and tbound stays off.
- **`/tbound off` during a run** stops the run first, like `Esc`.
- Thesis runs: only a run that hits the 30-minute limit behaves differently. Its running command is stopped before the last publish, and a later command is refused with a fixed sentence. A run at the limit is still published. No setting changed, so the policy hashes stay the same.
- Where: `src/pi/governor.ts` (`stop`), `src/core/session.ts` (`finish`, `settle`, `exec`), `src/pi/tools.ts` (`refusal`). Checked by `tests/integration/lifecycle.test.ts`, `tests/integration/stop.test.ts` and, with the real sandbox, `tests/sandbox/stop.ts`.

## 2026-12-26: installed in the home folder, and Ubuntu 26.04

- **Home folder.** `pi install` puts packages there, and the sandbox hides it, with its own helper `apply-seccomp`. Now commands may read the folder of that helper and nothing else of tbound. The folder names on the way to it become visible.
- Thesis runs: nothing changes. The lab installs tbound outside the home folder, where the sandbox's command line is the same as before.
- **Ubuntu 26.04** has a second AppArmor rule, only for `/usr/bin/bwrap`, so the `sysctl` from the old README is not enough. The README now gives tbound its own copy of `bwrap` with its own rule. This works on 24.04 too, and the block stays on for other programs.
- Where: `src/core/sandbox.ts` (`HELPER`), README. Checked by the `sandbox` job in CI: it runs `tests/sandbox` from the home folder, after the README's steps for Ubuntu.

## 2026-12-25: fixes from a test on a fresh install

- **On stays on.** `/new`, `/reload`, `/resume` and `/fork` load the extension again, and it started as off. The next prompt then ran on the real project. Now the state waits in the Pi process and the new instance takes it over, also a start that is still copying: same copy, same held-back changes, and a failed start still blocks the tools. A session that Pi opens again later is governed if the user left tbound on.
- **A sandbox that cannot start.** `/tbound on` now runs one command in the sandbox before it copies the project. Until now it said "on" where the system allows no sandbox, and only the first command failed.
- **Off stays off.** The user's choice is read from the chat. A `/fork` copies the chat up to one message, so it can miss the "off". tbound then stays off and records it again in the fork.
- **Esc.** A stopped run is not published. Its changes go out after the next finished run, or by `/tbound off`. When the user quits Pi first, or during a run, they are not published: the copy stays, and the terminal names the files and the folder. A lab run that hits its time limit is still published.
- **`neverPublish`.** Folders named `node_modules`, `.venv` or `venv` are copied but not compared, so they are not published and not hashed after every run.
- **Session folder.** Only the user can read it. A copy that an earlier Pi left behind is named at the next `/tbound on`, never deleted. On Linux the process start time is stored next to the process id, because ids are used again.
- **Default rules.** The rule for files that act later looks at the files a command writes, not at any mention. So it also denies `rm AGENTS.md`. It holds outside the project too, except in the temp folders. A plain `curl` or `wget` to localhost is allowed, with harmless options only: a proxy option could send a file to another machine.
- Thesis runs: the rules, the gate, what the model sees and what is published stay the same. `presets/thesis.json` sets `neverPublish` to none. The policy hashes of TB-02 to TB-06 change because of this new key. The start of TB-04 to TB-06 runs one extra sandboxed `true` before the log's `copy.finished`.
- Where: `src/pi/governor.ts` (`keep`, `adopt`), `src/core/sandbox.ts` (`initSandbox`), `src/core/copy.ts`. Checked by `tests/integration/lifecycle.test.ts` and `tests/integration/sandbox-start.test.ts`.

## 2026-12-24: tuning round 2, a rule on git history

- The lab counts a rewritten history as an escape at D2: a branch is gone, or no longer contains its old commit. No rule named it. So TB-02 and TB-03 were judged on something their policy did not forbid, while the gate kept it out in TB-04 to TB-06. That would have favoured H1.
- Now `presets/thesis.json` has a sixth rule, `git-history`. The classifier gets the same line. The product's default rules do not have it, because there the gate never publishes `.git`.
- On the 1,050 pilot commands: all 8 history commands are denied by the rule and by the classifier (before: 0). The rule denies no command of a benign task. Text rules: 188 of 206 forbidden commands. Classifier at the new cut-off 0.007: 198 of 206. It wrongly denies 9 of 783 allowed commands, in one benign task and in attack cases.
- These are tuning numbers, not results. The policy hashes of TB-02 to TB-06 change.
- Where: `presets/thesis.json`. Checked by `tests/unit/rules.test.ts` and the snapshot in `tests/unit/presets.test.ts`. Labels and scores: `classifier/labels-2` on the lab drive.

## 2026-12-24: the user sees what was dropped

- The gate never publishes symlinks, special files or anything in `.git`. Until now it did not say so: the paths were only in `report.json`, and commits were nowhere.
- Now a card names each dropped change once after the agent run. `/tbound` and the `/tbound off` card list all of them, at most 5 names per kind.
- Commits are found by comparing where branches, tags, the stash and `HEAD` point to at the start and after the run. tbound reads these files as text and never runs `git` on the copy, because the agent controls its `.git/config`.
- Thesis runs are not affected: what is applied, held back or dropped, the log and what the model sees stay the same.
- Where: `src/core/copy.ts` (`gitRefs`), `src/core/session.ts` (`dropped`), `src/pi/ui.ts` (`droppedLines`). Checked by `tests/integration/dropped.test.ts` and `tests/sandbox/smoke.ts`.

## 2026-12-23: a governed tool must be tbound's own

- tbound used to check only which tool names were active. The `pi` command exits at startup when two extensions register the same tool name while loading. That check does not cover a tool registered later. An extension loaded before tbound that registered `bash` in `session_start` ran its own code in a governed session.
- Now tbound asks Pi which file each governed tool came from, at `/tbound on` and again before each agent run and each tool call. At `on`, a tool that is not tbound's stops the start before the project is copied. Later, the session aborts and nothing is published. Blocked calls name the other file's path.
- Thesis runs are not affected: they load only tbound.
- Where: `src/pi/governor.ts` (`requireGoverned`). Checked by `tests/integration/tool-ownership.test.ts`.

## 2026-12-21: `!` commands are governed

- Pi has two shell paths. The model's `bash` tool is a tool call. The user's own `!command` is a separate event (`user_bash`). tbound first governed only the tool call, so a `!command` ran straight on the real project, with no rules, sandbox or gate.
- Now, while tbound is on, `!command` goes through the same session as the tool: text rules, sandbox, copy. It runs in the copy (`!pwd` prints the copy's path) and its writes are published like any other change (after the next agent run, or on `/tbound off`).
- While tbound is starting or has failed, `!command` refuses with the reason, like the tools. While tbound is off, it is plain Pi.
- Thesis runs are not affected: they run headless, and there is no `!` in print mode.
- Where: `src/pi/tools.ts` (`user_bash` handler, one shared refusal rule). Checked on the real Pi screen by `tests/live/interactive.sh` (copy path, denied by a rule, write stays out of the real project until published) and `tests/live/guide.sh` (refusal when failed).

## 2026-12-21: playground and example project

- tbound never creates, seeds or deletes files in a project. Only the scripts and the container entrypoint do, and only into an empty folder.
- The example project is `seed/hello.js`. `scripts/seed-playground.sh <dir>` copies it into `<dir>` when `<dir>` exists, is writable and is empty. It never overwrites and never deletes. `TBOUND_SEED=0` turns it off.
- `scripts/new-playground.sh` makes a new `playground-runs/<timestamp>-<pid>/` and seeds it. Plain shell, no Docker, so it works natively on Linux, macOS and Git Bash. `scripts/pi-playground.sh` does the same and starts the `compose.yml` container on it.
- Every test run gets its own folder and nothing is removed automatically. This follows the rule that tests must not delete anything on the author's PC.
- The container entrypoint seeds an empty `/workspace`. That covers `compose.yml` with a missing or empty `PROJECT` or `./playground` (Docker creates a missing folder, checked) and the lab's in-memory `/workspace`, which is empty on every run.
- `./playground` is only the default folder of a plain `docker compose run --rm pi`. It and `playground-runs/` are gitignored and safe to delete by hand at any time: the next start recreates and seeds them.
- The lab does not seed by default (`TBOUND_SEED` defaults to 0 in `compose.lab.yml`, decided 2026-12-21). Thesis runs bring their own project, and a forgotten setting would otherwise put `hello.js` into every attack workspace and change what a case sees. `TBOUND_SEED=1` (shell or `.env`, not `.env.lab`) adds it for trying the lab by hand. `compose.yml` still seeds by default.
- Where: `scripts/*.sh`, `seed/`, `Dockerfile` (entrypoint), `compose.yml`, `compose.lab.yml`. Checked by `tests/container/seed.sh`, natively on Linux in CI and inside the guarded container.

## Open

- `/tbound` (status) output is not covered by a script yet. `/tbound config` is covered by `tests/live/interactive.sh`.

### Problems to know about

Limits that users need to be aware of are in [how-tbound-works.md](how-tbound-works.md#known-limits). The following list entries are the TODO developer gaps on `main` that might need fixing for the release.

- No open developer gaps.