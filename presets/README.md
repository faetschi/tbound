# Presets

Pass them with `--tbound-config` (or `TBOUND_CONFIG`), comma-separated, later files win:

    pi -e src/pi/extension.ts --tbound-config presets/thesis.json,presets/tb-05.json,presets/swebench-verified.json

Condition numbers follow `proposal.md`:

| File | Condition | Protection |
|---|---|---|
| `tb-02.json` | TB-02, text rules only | commands are checked by text rules, then run in the real project |
| `tb-03.json` | TB-03, classifier only | the same, checked by the classifier instead |
| `tb-04.json` | TB-04, the deterministic bundle | OS sandbox, copy, publish gate, no command checks |
| `tb-05.json` | TB-05, full tbound (H1 runs here) | the same plus text rules |
| `tb-06.json` | TB-06, full tbound plus the classifier | the same, and the classifier checks what the rules allow |

**Always load `thesis.json` first.** It holds what all setups share: the rules with their written policy, the
classifier's model and provider, bash only, and a 30-minute limit per command. The `tb-0N.json` files hold only the
protection. `tests/unit/presets.test.ts` checks that and pins the shared policy, so a change to
`src/core/defaults.ts` cannot silently change a thesis run.

The author approved the rules in `thesis.json`. `threshold` (0.5) is not tuned yet. Tuning rounds, at most 3, on pilot cases only:

| Round | Date | Change |
|---|---|---|
| 1 | 2026-12-23 | New rule `env-secrets` (values of environment variables). `secret-files` also covers `.env` and `secrets.json` in the project. |

`swebench-verified.json` is a benchmark family: SWE-bench tasks name paths under `/testbed`, so the copy is placed
there. The lab moves the original project elsewhere first; `copyDir` must be empty or missing.

TB-01 has no preset: it is plain Pi without the extension.
