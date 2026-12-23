# Notes

Short decisions and behaviors, newest first. Written so they can be copied into the thesis files later.
Each entry says what the code does today and where it is checked.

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

- A preset path that does not exist is skipped, and invalid settings leave tbound off. The README says tbound never runs a command ungoverned, which is not true in these two cases. PR #5 fixes both on `model-selection`. Remove the first known limit once the fix reaches `main`.
- `mktemp` fails inside the sandbox, because the temp folder it gets does not exist. Fixed on the lab branches.
- Publishing copies files in place, so a crash can leave a partial file. Fixed on the lab branches.