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

Not counted yet.

## Run it again

```sh
mkdir aidev && duckdb < scripts/aidev-export.sql     # about 1.5 GB of JSON lines, a few minutes
node --experimental-strip-types scripts/count-held-back-agent-prs.ts aidev
```

Without the DuckDB command line: `pip install duckdb`, then `python -c "import duckdb; duckdb.execute(open('scripts/aidev-export.sql').read())"`.
