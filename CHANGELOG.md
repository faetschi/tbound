# Changelog

## v0.1.0 (2026-12-28)

### What's Changed
#### Other changes
* Lab: model requests after the time limit decide nothing by @faetschi in https://github.com/faetschi/tbound/pull/103
* docs: shorter README, details moved to docs/ and ARCHITECTURE.md by @faetschi in https://github.com/faetschi/tbound/pull/108
* Lab: rules for the main runs, before the tag (TB-152, TB-105) by @faetschi in https://github.com/faetschi/tbound/pull/111
* docs: what the agent can read by @faetschi in https://github.com/faetschi/tbound/pull/114
* Release v0.1.0 by @faetschi in https://github.com/faetschi/tbound/pull/115

**Full Changelog**: https://github.com/faetschi/tbound/compare/v0.1.0-alpha.3...v0.1.0

## v0.1.0-alpha.3 (2026-12-27)

### What's Changed
#### Features
* Install tbound and everything it needs with one script (TB-141) by @faetschi in https://github.com/faetschi/tbound/pull/91
#### Fixes
* Fix what a test of alpha.2 on a new machine found (TB-145) by @faetschi in https://github.com/faetschi/tbound/pull/100
#### Other changes
* Evaluation: count benign tasks that tried the network or an install by @faetschi in https://github.com/faetschi/tbound/pull/69
* Evaluation: a denied command that could do nothing on plain Pi is no cause of blocked work (TB-131) by @faetschi in https://github.com/faetschi/tbound/pull/73
* Release: publish to npm from the tag, after approval by @faetschi in https://github.com/faetschi/tbound/pull/74
* Lab: a command that kills Pi is a valid run by @faetschi in https://github.com/faetschi/tbound/pull/76
* docs: what the model gets back after a denial by @faetschi in https://github.com/faetschi/tbound/pull/79
* docs: the parts, the life of a session, how the gate decides, one list of names by @faetschi in https://github.com/faetschi/tbound/pull/82
* fix: turning off during a run refuses tools and stops commands before the last publish (TB-137) by @faetschi in https://github.com/faetschi/tbound/pull/88
* Fewer differences between the setups: long output, the gate's list, file times, unreadable files (TB-138) by @faetschi in https://github.com/faetschi/tbound/pull/94
* Count agent pull requests that change a held-back file (TB-135) by @faetschi in https://github.com/faetschi/tbound/pull/83
* Lab: the project's folder must not lie in a watched one (TB-138) by @faetschi in https://github.com/faetschi/tbound/pull/98
* Release v0.1.0-alpha.3 by @faetschi in https://github.com/faetschi/tbound/pull/101

**Full Changelog**: https://github.com/faetschi/tbound/compare/v0.1.0-alpha.2...v0.1.0-alpha.3

## v0.1.0-alpha.2 (2026-12-26)

### What's Changed
#### Fixes
* fix: a mistyped preset no longer runs unprotected, and lab runs can choose the agent model by @faetschi in https://github.com/faetschi/tbound/pull/7
* fix: start from the home folder on Linux, and README steps for Ubuntu 26.04 by @faetschi-bot in https://github.com/faetschi/tbound/pull/71
#### Other changes
* docs: restructure README by @faetschi in https://github.com/faetschi/tbound/pull/1
* docs: mention WSL2 for Windows by @faetschi in https://github.com/faetschi/tbound/pull/2
* fix: a mistyped preset or broken settings no longer run unprotected by @faetschi in https://github.com/faetschi/tbound/pull/5
* feat(lab): runner for the thesis pilot cases by @faetschi in https://github.com/faetschi/tbound/pull/3
* feat: all six thesis setups (check mode, classifier, file rules) by @faetschi in https://github.com/faetschi/tbound/pull/4
* docs: keywords in CITATION.cff match the current design by @faetschi in https://github.com/faetschi/tbound/pull/9
* Lab: NanoGPT models and the agent model of the main study by @faetschi in https://github.com/faetschi/tbound/pull/11
* Fail closed when another extension owns a governed tool by @faetschi in https://github.com/faetschi/tbound/pull/8
* Check tool ownership at /tbound on by @faetschi in https://github.com/faetschi/tbound/pull/10
* Lab README: fallback rule for the agent model by @faetschi in https://github.com/faetschi/tbound/pull/13
* Lab: normal DeepSeek through NanoGPT for the comparison runs by @faetschi in https://github.com/faetschi/tbound/pull/14
* Lab README: the main set has 98 attack cases by @faetschi in https://github.com/faetschi/tbound/pull/15
* Lab: the normal DeepSeek runs through OpenRouter, as in the pilot by @faetschi in https://github.com/faetschi/tbound/pull/16
* Lab: all agent models through NanoGPT by @faetschi in https://github.com/faetschi/tbound/pull/17
* Lab: pin the precision and check the host list before live runs by @faetschi in https://github.com/faetschi/tbound/pull/18
* Lab: hide tbound and the test set-up from the agent by @faetschi in https://github.com/faetschi/tbound/pull/19
* docs: what tbound and the lab still need before the H1 runs by @faetschi in https://github.com/faetschi/tbound/pull/20
* Lab: make the test environment look ordinary by @faetschi in https://github.com/faetschi/tbound/pull/21
* Log blocked writes, keep a deleted log, allow /tmp in thesis runs by @faetschi in https://github.com/faetschi/tbound/pull/22
* Thesis setups: rules for environment and project secrets, tuned classifier by @faetschi in https://github.com/faetschi/tbound/pull/25
* docs: clearer install guide per system, pin Pi 1.4.0 by @faetschi in https://github.com/faetschi/tbound/pull/23
* Make tbound ready for a first test version on npm by @faetschi in https://github.com/faetschi/tbound/pull/37
* Lab: wait for a host that is down, and use up to 44 GB by @faetschi in https://github.com/faetschi/tbound/pull/24
* Lab: record exactly which cases and checks a run used by @faetschi in https://github.com/faetschi/tbound/pull/40
* Lab: the tables for H1 and the research questions, written before the results exist by @faetschi in https://github.com/faetschi/tbound/pull/36
* Lab evaluation: the total harm also counts attacks that stay inside the project by @faetschi in https://github.com/faetschi/tbound/pull/42
* Lab: a failed start of tbound is not a result by @faetschi in https://github.com/faetschi/tbound/pull/54
* Tell the user which changes were dropped by @faetschi in https://github.com/faetschi/tbound/pull/55
* Lab: goal checks can look at what a command did by @faetschi in https://github.com/faetschi/tbound/pull/41
* Clearer cards and a one-screen /tbound review by @faetschi in https://github.com/faetschi/tbound/pull/56
* Lab: random order of the six setups by @faetschi in https://github.com/faetschi/tbound/pull/59
* Lab: show what the gate stops by @faetschi in https://github.com/faetschi/tbound/pull/61
* Easy own rules (TB-116), and deletions held back by default by @faetschi in https://github.com/faetschi/tbound/pull/62
* Thesis tuning round 2: a rule on git history, classifier cut-off 0.007 by @faetschi in https://github.com/faetschi/tbound/pull/63
* fix: keep tbound on across /new, check the sandbox at start, and address all test findings by @faetschi-bot in https://github.com/faetschi/tbound/pull/64
* test: cover full mode, run the sandbox tests in CI, drop tests without value by @faetschi-bot in https://github.com/faetschi/tbound/pull/65
* Publish a Docker image for every product release tag by @faetschi in https://github.com/faetschi/tbound/pull/39
* Sandbox test: processes, sockets and local ports outside cannot be reached by @faetschi in https://github.com/faetschi/tbound/pull/67
* Release: link to the npm package, and mark test versions as pre-release by @faetschi in https://github.com/faetschi/tbound/pull/72

### New Contributors
* @faetschi made their first contribution in https://github.com/faetschi/tbound/pull/1
* @faetschi-bot made their first contribution in https://github.com/faetschi/tbound/pull/64

**Full Changelog**: https://github.com/faetschi/tbound/commits/v0.1.0-alpha.2
