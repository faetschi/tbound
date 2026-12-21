# tbound

![tbound: a shield with steps inside, and a red line leaves through a gate in the shield and underlines the name](assets/trust-boundary-banner.png)

[![status: design phase](https://img.shields.io/badge/status-design%20phase-orange)](#status)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript-3178C6?logo=typescript&logoColor=white)](#tech-stack)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Governance for Pi. Install it like any Pi extension, use Pi as normal. tbound runs Pi's own tools (`bash`, `read`, `write`, `edit`) on a sandboxed copy of your project. Changes in safe places reach your project after every agent run. Changes to files that act later (CI config, git hooks, `package.json`, agent instruction files) are held back for you to review.

**Status: minimal working prototype for standalone use.** Copy, sandbox, text rules, publish gate and review work. Not yet built for the thesis: hook mode, LLM judge and classifier, launcher, lab. Nothing here is a result.

If tbound cannot start (no sandbox support, Windows host), it says so and its tools refuse. It never runs a command unsandboxed. To use Pi without it, start Pi without `-e`.

Design and thesis plan: the `tbound` thesis repository (`docs/tbound-prototype.md`, `tbound-thesis.md`).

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
    tools.ts            bash/read/write/edit re-registered with operations that act on the copy
    ui.ts               footer line, chat cards, /tbound and /tbound review
tests/                  unit tests (no I/O) and Linux integration tests
```

Rules: `src/core` never imports Pi. `src/pi/extension.ts` stays under 80 lines. No server, no database. Docker is only an option for Windows users.

## Known limits

- The agent does not see edits you make in your editor during a session: it works on the copy from session start. If you both change a file, the agent's version is held back, never written over yours.
- No network for commands, so `npm install` and `git push` fail inside the agent.
- Agent commits stay in the copy. Commit yourself after the changes land.
- `$HOME` is unreadable for commands. Toolchains installed under `$HOME` (nvm, pyenv) are not found. Install them under `/usr/local` or pass paths through `policy.extraEnv`.
- Publishing uses `copyFile`, not an atomic rename. There is no `changes.patch` yet.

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
docker compose run --rm pi                   # works on ./playground; /login and /model inside Pi, any provider
$env:PROJECT="C:/code/myapp"; docker compose run --rm pi   # or on another folder
```

## Configuration

tbound has no built-in choices you cannot change. Every default lives in `src/core/defaults.ts`; you change them in JSON, never in code:

1. `~/.pi/agent/tbound.json`, your personal settings
2. `--tbound-config <file>` or `TBOUND_CONFIG=<file>`, a preset on top (for example a thesis condition)

Later sources win key by key. A setting replaces the default whole (copy a list to extend it; `/tbound config` prints the active settings). Unknown keys and wrong types stop tbound from starting, with the file and key named. A `tbound.json` inside the project is never read: the governed project must not loosen its own rules.

```json
{
  "allowedPaths": ["src/**", "tests/**"],
  "network": { "allowedDomains": ["registry.npmjs.org"] },
  "rules": [{ "id": "no-make", "pattern": "^make\b", "reason": "use npm scripts" }]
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
| `sessionRoot` | where copies and logs go (empty: system temp) |
| `promptNote` | text added to the system prompt (empty: none) |
| `conditionId` | label in the audit log |

For the thesis, keep `promptNote` the same in every condition (or empty everywhere), so prompts do not differ between conditions.

## Using it

You chat with Pi as usual. tbound adds:

- a footer: `tbound ● 12 ran · 1 denied · 5 applied · 1 held back`
- a card in the chat when a command is denied or a change is held back (never sent to the model)
- `/tbound`: status, held-back files and the log folder
- `/tbound review`: pick a held-back change and apply it to your project
- `/tbound config`: the active settings and the files they came from

Allowed changes reach your project after every agent run. Held-back files stay in `meta/review/` under `$TMPDIR/tbound/<session>/`, with `report.json` and the audit log `audit.jsonl`. The copy is deleted when Pi exits.

## Lab container (attack cases)

`compose.lab.yml` mounts nothing from Windows (tmpfs only, read-only root), caps CPU, memory and processes, and reaches the internet only through an `egress` proxy that allows `openrouter.ai`. Put a dedicated, spend-limited key in `.env.lab`.

```
docker compose -f compose.lab.yml run --rm pi
```

## Tests

- `npm test`: unit tests and copy-and-publish tests. No sandbox, runs anywhere.
- Container tests run through `scripts/container-test.sh`, which starts a fresh container with **no host folders mounted**. A guard (`tests/container/guard.sh`) runs first and stops the test if the container has any mount besides its own root, Docker's generated files and tmpfs. Test projects live only in the container's `/tmp`; nothing on your machine can be changed.
  - `scripts/container-test.sh tests/container/smoke.sh`: real sandbox checks, no model.
  - `TBOUND_TEST_PROVIDER=anthropic TBOUND_TEST_MODEL=claude-haiku-5-5:high ANTHROPIC_API_KEY=... scripts/container-test.sh tests/live/basic.sh`: live end-to-end check with any provider and model.
- Never run tests in the `compose.yml` container: it mounts your project folder read-write by design.

## Where this differs from `tbound-prototype.md`

- No launcher in the standalone path. The extension starts the session itself. A launcher stays an optional wrapper for lab runs.
- The gate runs after every agent run (`policy.publish: "each-run"`), not only at the end. Thesis runs use `"end"`. The final state is the same.
- The extension also re-registers `read`, `write` and `edit`, because Pi's own versions would write to the real project. A thesis run sets `policy.tools` to `["bash"]`.
- `src/` is split into `core/` and `pi/` so the core can serve other harnesses.
