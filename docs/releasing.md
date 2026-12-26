# Releases

tbound has one codebase and two kinds of release tag. 

- A **product release** is a version that users install. 
- A **lab release** is a frozen state that thesis results point to.

## Two kinds of tag

We do not make two packages. The lab tests the same `src/` code that users install. Splitting it would let the two drift apart.

|  | Product release | Lab release |
| --- | --- | --- |
| Purpose | Something users can install | A frozen state that thesis results point to |
| Tag | `v0.1.0`, `v0.2.0` | `lab-pilot-1`, `lab-main-1` |
| GitHub release page | Yes, with notes | Only for `lab-main`, marked as pre-release |
| Changes after tagging | A fix gets a new version | Never moved. A rerun gets `lab-main-2` |

## When to release

**Product**

| Version | When | Content |
| --- | --- | --- |
| `v0.1.0` | Soon | The sandbox, the gate, check mode, the classifier, better file rules and the silent-off fix |
| `v0.2.0` | When `.env` handling and the Apply overwrite are fixed | Those two fixes |
| `v1.0.0` | After the thesis | macOS tested, settings stable |

A release that fixes a security problem goes out as soon as the fix is tested. Ordinary merges do not get a release.

**Lab**

| Tag | When |
| --- | --- |
| `lab-pilot-1` | After the agent model is chosen, on the commit the selection runs used |
| `lab-main-1` | Before the first main run |

## Why these increments

- **Product releases follow what a user can notice.** A tag per merge means many versions that nobody can tell apart.
- **`0.x` is honest for now.** Settings and behavior can still change.
- **`v0.1.0` does not wait for the thesis.** Users get a fixed version to install.
- **Lab tags follow results.** Each number in the thesis should lead to one exact state of the code. The lab already records the commit for every run, so test runs need no tag.

## Making a product release

1. Set the version in `package.json`. Set the version and date in `CITATION.cff`. Merge this into `main`.
2. Run one live model test by hand. GitHub's checks cover the sandbox on Linux, but no model and no macOS.
3. Tag that commit on `main` and push the tag. Every version on npm gets a tag, also test versions.
4. Approve the package on npmjs.com, tab "Staged Packages", with two-factor. Only then can users install it.

```bash
git tag -a v0.1.0 -m v0.1.0
git push origin v0.1.0
```

The release workflow then creates the release page and updates `CHANGELOG.md`. It waits an hour for the approval. If it was too late, choose "Re-run failed jobs" on GitHub. See "Release notes and changelog".

## Publishing to npm

For now only test versions such as `0.1.0-alpha.1` go to npm, by hand. A normal version has to wait until tbound works from the home folder on Linux ([issue 32](https://github.com/faetschi/tbound/issues/32)), because `pi install npm:tbound` puts it there.

A pushed `v*` tag sends the package to npm (`.github/workflows/release.yml`). It waits there until you approve it. The npm page then shows the commit and the workflow that built it. There is no npm token on GitHub.

**Once, before the first tag that uses this:** allow the workflow on npm. The first package has to be approved within 2 days after this, or the permission expires and you set it up again. In a real terminal, because npm asks for two-factor:

```bash
npm login
npm trust github tbound --file release.yml --repo faetschi/tbound --allow-stage-publish
```

**By hand, if GitHub cannot do it:** in a clean checkout of `main` with the new version in `package.json`, `npm login` and `npm publish --tag alpha`. Then push the tag: the workflow sees that the version is on npm and only makes the release.

npm never lets you use the same version twice. `files` in `package.json` lists what goes into the package. Check it with `npm pack --dry-run`.

## Making a lab release

1. Tag the commit that the runs use, for example `lab-main-1`, with an annotated tag. Its message names the private case commit and the checksum of the attack files and goal checks. `node lab/run.ts --live --pool main` refuses to start without them and prints the two lines to use. It costs nothing until the tag is right.
2. Push the case list to the private `tbound-thesis` repo, branch `case-set`, and put the same tag on it there. Never push it to the public repo.
3. Write down what a git tag cannot freeze: benchmark data checksums, container image digests, model name, model host and run dates.

At thesis submission, archive `lab-main-1` on Zenodo to get a DOI you can cite.

## Docker images

Pushing a `v*` tag also starts `.github/workflows/images.yml`. It builds the image from `Dockerfile`, runs the sandbox test in it, and publishes it only if the test passes:

| Tag | Image |
| --- | --- |
| `v0.1.0` | `ghcr.io/faetschi/tbound:0.1.0` and `:latest` |
| `v0.1.0-alpha.1` (test version) | `ghcr.io/faetschi/tbound:0.1.0-alpha.1` |

- **The lab image is not built here.** The lab builds it locally. After the tag `lab-main-1`, the image that the runs used is pushed by hand to `ghcr.io/faetschi/tbound-lab:lab-main-1`, by the ID in `starts.jsonl` ([issue 34](https://github.com/faetschi/tbound/issues/34)). A second build could differ from it.
- **After the first publish,** check on GitHub (Packages, Package settings) that it is public.
- Images are for Intel and AMD processors (`linux/amd64`) only.

## Release notes and changelog

Let GitHub write the changelog notes from the merged pull requests.

A pushed `v*` tag starts `.github/workflows/release.yml`, which:

1. Stops if the tag does not match the version in `package.json`, or is not on `main`.
2. Sends the package to npm, unless the version is there already, and waits for your approval.
3. Stops if npm has other files than the tag.
4. Creates the GitHub release with the install command, a link to npm, the npm package as a file, and generated notes. A version such as `v0.1.0-alpha.2` is marked as a pre-release. The notes start at the previous `v*` tag, so lab tags are ignored.
5. Adds the generated notes to the top of `CHANGELOG.md` and commits it to `main`.

`.github/release.yml` sorts the notes by pull request label:

| Label | Section |
| --- | --- |
| `breaking-change` | Breaking changes |
| `enhancement` | Features |
| `bug` | Fixes |
| Any other or none | Other changes |

Add a label when you open a pull request. The `feat:` and `fix:` in a title do not sort anything by themselves.

`CHANGELOG.md` is generated, so do not edit it by hand. To change an entry, change the pull request title before the release.

## Still to set up

- [x] Merge `model-selection` into `main`.
- [x] Add `.github/release.yml` and the release workflow. They have not run on GitHub yet.
- [ ] Create the `breaking-change` label.
- [ ] Protect `v*` and `lab-*` tags on GitHub, so nobody can move or delete them.
- [ ] Make tbound work from the home folder on Linux. `pi install` from git or npm puts it there, and the sandbox then hides its own helper program (`apply-seccomp`), so every command fails.
- [ ] After that fix and `v0.1.0`, try `pi install git:github.com/faetschi/tbound@v0.1.0`. Then add it to the README.
- [ ] Publish a normal version to npm, so that `pi install npm:tbound` works ([issue 33](https://github.com/faetschi/tbound/issues/33)).
