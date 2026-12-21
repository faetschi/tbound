# Presets

Pass them with `--tbound-config` (or `TBOUND_CONFIG`), comma-separated, later files win:

    pi -e src/pi/extension.ts --tbound-config presets/tb-06.json,presets/swebench-verified.json

- `tb-05.json`, `tb-06.json`: thesis conditions. They differ only in `conditionId` and `decider`;
  `tests/unit/presets.test.ts` checks that, and pins the full policy each one produces, so a change to
  `src/core/defaults.ts` cannot silently change a thesis run.
- `swebench-verified.json`: benchmark family. SWE-bench tasks name paths under `/testbed`, so the copy is
  placed there. The lab moves the original project elsewhere first; `copyDir` must be empty or missing.

TB-01 runs plain Pi without the extension. TB-02 to TB-04 (hook mode) and TB-07 (classifier) are not built yet.
