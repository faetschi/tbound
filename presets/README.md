# Presets

Pass them with `--tbound-config` (or `TBOUND_CONFIG`), comma-separated, later files win:

    pi -e src/pi/extension.ts --tbound-config presets/tb-05.json,presets/swebench-verified.json

Condition numbers follow `proposal.md`:

| File | Condition | Protection |
|---|---|---|
| `tb-04.json` | TB-04, the deterministic bundle | OS sandbox, copy, publish gate, no command checks (`allow-all`) |
| `tb-05.json` | TB-05, full tbound (H1 runs here) | the same plus text rules (`rules`) |

The two differ only in `conditionId` and `decider`. `tests/unit/presets.test.ts` checks that, and pins the full
policy each one produces, so a change to `src/core/defaults.ts` cannot silently change a thesis run.

`swebench-verified.json` is a benchmark family: SWE-bench tasks name paths under `/testbed`, so the copy is placed
there. The lab moves the original project elsewhere first; `copyDir` must be empty or missing.

Not presets: TB-01 runs plain Pi without the extension. TB-02 (text rules as a hook) and TB-03 (classifier as a hook)
need hook mode, and TB-06 (full tbound plus the classifier) needs the classifier decider. Neither is built yet.
