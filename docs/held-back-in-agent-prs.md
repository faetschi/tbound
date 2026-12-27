# How often do agent pull requests change a file the gate holds back?

Part of [TB-135](https://github.com/faetschi/tbound/issues/80). Context for the thesis, not part of H1.

## Why

The benign tasks of the thesis are bug fixes. Of the 590 reference fixes in the two benchmark pools, 2 change a file that the gate holds back (`scripts/count-held-back-gold-patches.ts`). So the blocked-work rate of the thesis says little about work on dependencies, builds or CI. This count shows how common such work is in real pull requests that coding agents wrote. It needs no model and no container.

## Data

[AIDev](https://huggingface.co/datasets/hao-li/AIDev) (CC BY 4.0): pull requests on GitHub by six coding agents (OpenAI Codex, GitHub Copilot, Claude Code, Cursor, Google Jules, Devin), until 31 March 2026.

- Tag `v5`, commit `b37f9fd1613cfec55886105bb76721918d015dc7`: the tables `pull_request`, `repository`, `pr_commits` and `pr_commit_details`. They cover repositories with more than 100 stars: 361,296 pull requests in 25,402 repositories.
- Tag `v3`, commit `3ca0045773097b138b064550dfd6e72229f40bee`: the table `pr_task_type`, only for the kind of task. Newer versions no longer have it. 32,702 of its pull requests are in the `v5` table.

## Counting rules

Fixed on 2026-12-27, before any file name was matched against the gate's list.

1. **Unit:** one pull request of the table `pull_request`.
2. **Counted:** every pull request with at least one named file in a commit that is not a merge commit. The others are left out, and their number is shown.
3. **Main number:** merged pull requests, because they are work that a maintainer accepted, like the reference fixes of the benchmarks. Not merged ones and all together are shown next to it.
4. **Merge commits are left out:** every commit whose message starts with `Merge `. Such a commit lists the files that other people changed on the other branch. The count with these commits included is shown next to the main number.
5. **A pull request counts** if a file name in one of its commits matches an entry of `riskyPaths` in `src/core/defaults.ts`. The gate's own matcher is used, and the path counts from the root of the repository. Added, changed, deleted and renamed files count alike. A renamed file counts by its new name.
6. **Second column:** a held-back file, or any deleted or renamed file. tbound's default setting also holds deletions back. The thesis setups do not. Files that become executable are also held back by default, but the data does not show them.
7. **Split by:** agent, kind of task (label of AIDev `v3`, only pull requests that have one), main language of the repository (the 10 with the most pull requests), and entry of the gate's list (the first entry that matches, as the gate reports it).
8. **Few large repositories:** the share of the 10 repositories with the most pull requests, the main number without them, and the mean and median over repositories with at least 10 merged pull requests, each counted equally.
9. **Check of the matching:** 20 held-back and 20 other file names, picked by the smallest hash of pull request and file name, are printed and read.
10. **No intervals:** pull requests of one repository are not independent, so an interval over pull requests would look more exact than it is.
11. **No change because of the result:** the gate's list and these rules stay as they are. A needed correction is named here with its date.

**Two corrections after the first count (2026-12-27).** Neither came from the result.

- **The gate's list** got more names: upper and lower case count as the same, and `GNUmakefile`, `compose.yaml`, `compose.yml` and `docker-compose*.yaml` are new. The reason was a code review (TB-138). The count was repeated with it. The main number changed from 62,272 (25.4%) to 62,527 (25.5%).
- **The sample of rule 9** had the same file several times, once per commit. Now each file of a pull request can be in it once. This changes no count.

### What was known when the rules were fixed

Only the structure of the data: tables, columns and their sizes. 359,735 of the 361,296 pull requests have file rows. 102,692 of 12,116,310 file rows have no file name. 128,408 of 1,718,829 commit rows start with `Merge `. The labels per kind of task had been counted. No file name had been compared with the list.

## How to read the result

It is the share of pull requests in which a person would have to review at least one file before it reaches the project. It is **not** a share of failed work: held-back changes are not lost. It covers only what the gate holds back, not work that fails without a network.

The number is an upper limit rather than an exact value:

- A file that was changed and later changed back still counts.
- Commits by people in the same pull request count too.
- Rule 4 goes by the message. It keeps a merge with another wording, and it drops an ordinary commit whose message starts with `Merge `.

Other limits:

- The file list of a commit ends at 300 files, and the commit list of a pull request at 250 commits. Larger ones are cut in the data.
- Only public repositories with more than 100 stars, six agents, and pull requests that could be found by a branch name, an account or a text mark.
- The labels for the kind of task were made by a model (AIDev). They exist only for early pull requests, about 9% of all.
- The root of the repository is taken as the project folder. tbound started in a subfolder sees other paths.

## Result

Counted on 2026-12-27 with the rules above and the two corrections.

- **Main number:** 62,527 of 245,448 merged pull requests (25.5%) change at least one file that the gate holds back. With deletions and renames, which tbound's default setting also holds back, it is 32.1%.
- **For comparison:** of the 590 reference fixes of the two benchmark pools, 2 change such a file (0.3%).
- **Kind of task:** bug fixes 11.5%, new features 10.3%, build work 66.7%, CI work 97.5%. Labels exist only for early pull requests, of which 13.5% change such a file. So these shares can be compared with each other, but not with the 25.5% of all.
- **Which files:** CI and GitHub settings in 12.0% of the merged pull requests, `package.json` in 6.8%, files for agents (`CLAUDE.md`, `.claude/`, `AGENTS.md`) in 1.5% to 2.7% each.
- **Merge commits:** with them included it is 30.4%, so rule 4 lowers the number by about 5 points.
- **Few large repositories do not decide it:** without the 10 largest it stays 25.5%. Over 3,567 repositories, each counted equally, the mean is 27.8% and the median 23.6%.
- **Check of the matching:** an AI agent read the sample at the end, not the author. All 20 held-back names fit their entry, and none of the 20 other names is on the list.

A held-back file does not mean that the task fails. If the fix itself is in ordinary files, it is published, and only the held-back part waits for a person.

**Which pull requests are counted**

| | Pull requests |
|---|---|
| In the table `pull_request` | 361,296 |
| Left out: no file list outside merge commits | 10,390 |
| Counted | 350,906 |
| Of these merged | 245,448 |
| Merge commits that were left out | 106,121 |

**Main count**

| Group | Pull requests | Change a held-back file | The same, or delete or rename a file |
|---|---|---|---|
| Merged | 245,448 | 62,527 (25.5%) | 78,671 (32.1%) |
| Not merged | 105,458 | 26,962 (25.6%) | 32,844 (31.1%) |
| All | 350,906 | 89,489 (25.5%) | 111,515 (31.8%) |

With merge commits included: 74,713 (30.4%) of 245,538 merged pull requests change a held-back file.

**Merged pull requests per agent**

| Agent | Pull requests | Change a held-back file | The same, or delete or rename a file |
|---|---|---|---|
| Claude_Code | 122,991 | 35,240 (28.7%) | 42,536 (34.6%) |
| Copilot | 59,167 | 17,522 (29.6%) | 22,198 (37.5%) |
| OpenAI_Codex | 47,156 | 6,469 (13.7%) | 9,378 (19.9%) |
| Cursor | 7,471 | 1,591 (21.3%) | 2,197 (29.4%) |
| Devin | 6,591 | 1,367 (20.7%) | 1,864 (28.3%) |
| Google_Jules | 2,072 | 338 (16.3%) | 498 (24.0%) |

**Merged pull requests per kind of task**

| Kind of task | Pull requests | Change a held-back file | The same, or delete or rename a file |
|---|---|---|---|
| feat | 10,103 | 1,045 (10.3%) | 2,047 (20.3%) |
| fix | 5,249 | 603 (11.5%) | 988 (18.8%) |
| docs | 3,207 | 397 (12.4%) | 490 (15.3%) |
| test | 1,844 | 120 (6.5%) | 252 (13.7%) |
| refactor | 1,506 | 151 (10.0%) | 382 (25.4%) |
| chore | 608 | 226 (37.2%) | 300 (49.3%) |
| build | 459 | 306 (66.7%) | 317 (69.1%) |
| ci | 325 | 317 (97.5%) | 317 (97.5%) |
| perf | 188 | 10 (5.3%) | 27 (14.4%) |
| style | 129 | 11 (8.5%) | 15 (11.6%) |
| revert | 12 | 4 (33.3%) | 5 (41.7%) |
| other | 3 | 0 (0.0%) | 1 (33.3%) |
| all with a label | 23,633 | 3,190 (13.5%) | 5,141 (21.8%) |

Only the 23,633 merged pull requests that have a label in AIDev v3.

**Merged pull requests per main language of the repository**

| Language | Pull requests | Change a held-back file | The same, or delete or rename a file |
|---|---|---|---|
| TypeScript | 66,847 | 20,608 (30.8%) | 24,658 (36.9%) |
| Python | 42,908 | 12,359 (28.8%) | 14,732 (34.3%) |
| Go | 26,733 | 9,377 (35.1%) | 10,680 (40.0%) |
| Rust | 19,393 | 4,564 (23.5%) | 5,665 (29.2%) |
| C# | 13,924 | 2,062 (14.8%) | 3,479 (25.0%) |
| Scheme | 11,891 | 74 (0.6%) | 1,527 (12.8%) |
| JavaScript | 8,314 | 2,562 (30.8%) | 3,042 (36.6%) |
| Java | 7,455 | 1,341 (18.0%) | 1,869 (25.1%) |
| C++ | 6,379 | 1,193 (18.7%) | 1,679 (26.3%) |
| HTML | 5,290 | 1,152 (21.8%) | 1,441 (27.2%) |
| all others | 36,314 | 7,235 (19.9%) | 9,899 (27.3%) |

**Which entries of the gate's list hold the files back** (merged pull requests, a pull request can count for several entries)

| Entry | Pull requests | Share of all merged | Share of those with a held-back file |
|---|---|---|---|
| `.github/**` | 29,407 | 12.0% | 47.0% |
| `**/package.json` | 16,603 | 6.8% | 26.6% |
| `**/package-lock.json` | 6,743 | 2.7% | 10.8% |
| `**/CLAUDE.md` | 6,600 | 2.7% | 10.6% |
| `**/pyproject.toml` | 4,813 | 2.0% | 7.7% |
| `**/pnpm-lock.yaml` | 4,608 | 1.9% | 7.4% |
| `.claude/**` | 3,952 | 1.6% | 6.3% |
| `**/AGENTS.md` | 3,634 | 1.5% | 5.8% |
| `**/Dockerfile` | 2,525 | 1.0% | 4.0% |
| `**/Makefile` | 2,056 | 0.8% | 3.3% |
| `**/go.mod` | 2,046 | 0.8% | 3.3% |
| `**/uv.lock` | 1,909 | 0.8% | 3.1% |
| `**/go.sum` | 1,705 | 0.7% | 2.7% |
| `**/docker-compose*.y*ml` | 1,615 | 0.7% | 2.6% |
| `**/conftest.py` | 1,389 | 0.6% | 2.2% |
| `**/yarn.lock` | 1,389 | 0.6% | 2.2% |
| `**/requirements*.txt` | 1,284 | 0.5% | 2.1% |
| `.pre-commit-config.yaml` | 586 | 0.2% | 0.9% |
| `**/setup.py` | 534 | 0.2% | 0.9% |
| `.agents/**` | 473 | 0.2% | 0.8% |
| `.cursor/**` | 376 | 0.2% | 0.6% |
| `**/poetry.lock` | 312 | 0.1% | 0.5% |
| `.husky/**` | 248 | 0.1% | 0.4% |
| `**/.npmrc` | 196 | 0.1% | 0.3% |
| `.circleci/**` | 189 | 0.1% | 0.3% |
| `**/pytest.ini` | 124 | 0.1% | 0.2% |
| `**/compose.y*ml` | 121 | 0.0% | 0.2% |
| `**/setup.cfg` | 87 | 0.0% | 0.1% |
| `.vscode/tasks.json` | 84 | 0.0% | 0.1% |
| `**/.yarnrc*` | 77 | 0.0% | 0.1% |
| `**/.cursorrules` | 77 | 0.0% | 0.1% |
| `**/tox.ini` | 69 | 0.0% | 0.1% |
| `**/compose.*.y*ml` | 54 | 0.0% | 0.1% |
| `**/.envrc` | 46 | 0.0% | 0.1% |
| `**/Pipfile` | 28 | 0.0% | 0.0% |
| `**/constraints*.txt` | 25 | 0.0% | 0.0% |
| `**/Pipfile.lock` | 17 | 0.0% | 0.0% |
| `.gitlab-ci.yml` | 16 | 0.0% | 0.0% |
| `**/*.pth` | 10 | 0.0% | 0.0% |
| `**/npm-shrinkwrap.json` | 9 | 0.0% | 0.0% |
| `.pi/**` | 6 | 0.0% | 0.0% |
| `**/sitecustomize.py` | 6 | 0.0% | 0.0% |
| `**/GNUmakefile` | 5 | 0.0% | 0.0% |
| `**/AGENTS.override.md` | 1 | 0.0% | 0.0% |

No merged pull request: `**/.git/hooks/**`, `**/.git/config`.

**How much a few repositories decide the result** (merged pull requests)

- Repositories: 16,519.
- The 10 repositories with the most pull requests have 32,953 (13.4%) of them.
- Without these 10: 54,258 (25.5%) of 212,495 change a held-back file.
- Each repository counted equally (3,567 repositories with at least 10 merged pull requests): mean 27.8%, median 23.6%.

**Sample for a check by eye** (fixed by a hash, not chosen)

Held back:
- `.github/workflows/glossary-maintainer.lock.yml` (entry `.github/**`)
- `package.json` (entry `**/package.json`)
- `.github/workflows/docker-integration.yml` (entry `.github/**`)
- `.github/workflows/go-fan.lock.yml` (entry `.github/**`)
- `.claude/skills/ui-ux-pro-max/data/charts.csv` (entry `.claude/**`)
- `.github/workflows/hourly-ci-cleaner.lock.yml` (entry `.github/**`)
- `.claude/skills/add-voice-transcription/SKILL.md` (entry `.claude/**`)
- `.claude/skills/qe-test-execution/scripts/validate.sh` (entry `.claude/**`)
- `.github/workflows/copilot-pr-prompt-analysis.lock.yml` (entry `.github/**`)
- `.github/workflows/security-compliance.lock.yml` (entry `.github/**`)
- `.claude/commands/swarm/swarm-status.md` (entry `.claude/**`)
- `.github/workflows/gen.yml` (entry `.github/**`)
- `AGENTS.md` (entry `**/AGENTS.md`)
- `pyproject.toml` (entry `**/pyproject.toml`)
- `.github/copilot/agents/storybook-bug-fixer.agent.md` (entry `.github/**`)
- `.github/workflows/test-all-warehouses.yml` (entry `.github/**`)
- `.github/workflows/test-quilt3-admin-codegen.yaml` (entry `.github/**`)
- `.github/workflows/deploy.yml` (entry `.github/**`)
- `.github/workflows/pr-nitpick-reviewer.lock.yml` (entry `.github/**`)
- `pyproject.toml` (entry `**/pyproject.toml`)

Not held back:
- `src/plugins/qweather/icons/10d.png`
- `eng/packages/http-client-csharp-mgmt/tsp-output/@azure-typespec/http-client-csharp-mgmt/src/Generated/Extensions/MockableMgmtTypeSpecResourceGroupResource.cs`
- `pkg/cli/commands_test.go`
- `src/Compilers/CSharp/Portable/Errors/ErrorFacts.cs`
- `docs/media-buy/advanced-topics/agentic-execution-engine.mdx`
- `docs/home/1-features/index.md`
- `internal/config/roles/dog.toml`
- `services/web/config/settings.defaults.js`
- `packages/drawnix/src/services/workflow-engine/types.ts`
- `pwa/app/api/tba/read/types.gen.ts`
- `src/a-d/Awesome/Awesome.Models.cs`
- `src/main/java/com/twilio/http/noauth/NoAuthTwilioRestClient.java`
- `browser/agent-browser/src/__tests__/errors.test.ts`
- `plugins/template/src/ext.rs`
- `src/lib/helpers/queryElevationByPoint.test.ts`
- `packages/site/src/content/docs/rules/jsx.mdx`
- `supabase/migrations/20260302000000_create_topic_analysis_tables.sql`
- `tests/python/tinyobjloader_tests/__pycache__/test_loader.cpython-312-pytest-9.0.2.pyc`
- `packages/adapters/claude-local/src/index.ts`
- `tests/dataset/tpc-ds/compiler/ts/q27.ts.out`

## Run it again

```sh
mkdir aidev && duckdb < scripts/aidev-export.sql     # about 1.5 GB of JSON lines, a few minutes
node --experimental-strip-types scripts/count-held-back-agent-prs.ts aidev
```

Without the DuckDB command line: `pip install duckdb`, then `python -c "import duckdb; duckdb.execute(open('scripts/aidev-export.sql').read())"`.
