# Architecture

Sections follow the [ARCHITECTURE.md template](https://architecture.md/). Only the first one is written so far.

## 1. Project structure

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
    ui.ts               footer line, chat cards, the /tbound commands
    review.ts           the /tbound review screen
    settings.ts         the /tbound config menu
lab/                    runs the thesis attack and benign cases in containers (lab/README.md)
presets/                settings for the thesis setups and benchmarks (presets/README.md)
seed/                   the example project for playgrounds (hello.js)
scripts/                playground and test runners, plain shell, no Docker needed except container-test.sh
tests/                  unit, integration, sandbox, container and live model tests
```

Rules: `src/core` never imports Pi. `src/pi/extension.ts` stays under 80 lines. No server, no database. Using tbound does not need Docker; the lab does.

## 2. High-level system diagram

_To be written._ See [How tbound works](docs/how-tbound-works.md#the-parts).

## 3. Core components

_To be written._

## 4. Data stores

_To be written._

## 5. External integrations

_To be written._

## 6. Deployment and infrastructure

_To be written._ See [Releases](docs/releasing.md).

## 7. Security considerations

_To be written._ See [Known limits](docs/how-tbound-works.md#known-limits).

## 8. Development and testing

_To be written._

## 9. Future considerations

_To be written._ See [What is still planned](docs/how-tbound-works.md#what-is-still-planned).

## 10. Project identification

_To be written._

## 11. Glossary

_To be written._ See [Names in the diagrams](docs/how-tbound-works.md#names-in-the-diagrams).
