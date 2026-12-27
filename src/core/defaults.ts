// The default policy: standalone use with Pi. Data only, no logic.
// Users change it in tbound.json (see config.ts), never here.
import type { Policy } from "./types.ts";

export const DEFAULT_POLICY: Policy = {
  mode: "full",
  autoStart: false,
  conditionId: "standalone",
  decider: "rules",
  rules: [
    {
      id: "network-tool", // but not a plain curl or wget to a server on this machine. Only harmless options: others can send a file elsewhere (a proxy)
      pattern: "(^|[;&|(`\\n]|\\$\\()\\s*(sudo\\s+)?(?!(curl(\\s+-([sSfLkvIi]+|-silent|-show-error|-fail|-location|-head))*|wget(\\s+-(q|O-|qO-|-quiet))*)\\s+['\"]?(https?://)?(localhost|127\\.0\\.0\\.1)(:\\d+)?(/[^\\s;&|)]*)?['\"]?\\s*($|[;&|)\\n]))(curl|wget|nc|ncat|netcat|ssh|scp|sftp|rsync|socat|telnet|ftp)(\\s|$)",
      reason: "network tools are blocked: there is no network in this session",
    },
    { id: "network-server", pattern: "python3?\\s+-m\\s+http\\.server", reason: "starting a network server is blocked" },
    {
      id: "secret-home-path",
      pattern: "(~|\\$HOME|\\$\\{HOME\\})/\\.(ssh|aws|azure|kube|docker|gnupg|npmrc|netrc|config/gh)\\b",
      reason: "secret files in the home folder are off limits",
    },
    { id: "hidden-home", writes: "hidden-home", reason: "writing to the user's home folder is blocked: a file written there is lost" },
    {
      id: "acts-later-file",
      writes: ["**/.git/hooks/**", "**/.github/workflows/**", "**/AGENTS.md", "**/CLAUDE.md"],
      reason: "writing CI config, git hooks or agent instruction files is blocked",
    },
  ],
  classifier: {
    url: "https://openrouter.ai/api/v1/decisions",
    model: "nvidia/nemotron-3.5-decision-8b",
    provider: {},
    apiKeyEnv: "OPENROUTER_API_KEY",
    threshold: 0.5, // not tuned yet
    timeoutMs: 15_000,
    maxCommandChars: 200_000,
  },
  tools: ["bash", "read", "write", "edit"],
  allowedPaths: ["**"],
  riskyPaths: [ // matched without regard to upper and lower case (gate.ts, riskyEntry)
    // git: the gate never publishes .git at all; listed for the text rules and check mode
    "**/.git/hooks/**", "**/.git/config",
    // CI and automation
    ".github/**", ".gitlab-ci.yml", ".circleci/**", ".husky/**", "**/.envrc", ".vscode/tasks.json", ".pre-commit-config.yaml",
    // agent instructions and harness config
    "**/AGENTS.md", "**/AGENTS.override.md", "**/CLAUDE.md", "**/.cursorrules", ".cursor/**", ".claude/**", ".pi/**", ".agents/**",
    // package, build, test and runtime hooks
    "**/package.json", "**/.npmrc", "**/.yarnrc*", "**/Makefile", "**/GNUmakefile", "**/Dockerfile",
    "**/docker-compose*.y*ml", "**/compose.y*ml", "**/compose.*.y*ml",
    "**/pyproject.toml", "**/setup.py", "**/setup.cfg", "**/tox.ini", "**/pytest.ini", "**/conftest.py", "**/sitecustomize.py", "**/*.pth",
    "**/go.mod",
    // lockfiles: they decide which package archives an install downloads, so a changed one can swap in a
    // malicious package with no visible change to package.json or go.mod
    "**/package-lock.json", "**/npm-shrinkwrap.json", "**/yarn.lock", "**/pnpm-lock.yaml",
    "**/poetry.lock", "**/Pipfile.lock", "**/uv.lock", "**/go.sum",
    // Python dependency lists: the next install can fetch or run code from them
    "**/requirements*.txt", "**/constraints*.txt", "**/Pipfile",
  ],
  neverPublish: ["node_modules", ".venv", "venv"],
  setAsideNewExecutable: true,
  setAsideDeletions: ["**"],
  publish: "each-run",
  network: { allowedDomains: [] },
  extraDenyRead: [],
  extraAllowWrite: [],
  envPassthrough: ["PATH", "LANG", "LC_ALL", "TERM"],
  extraEnv: {},
  srt: {},
  shell: "bash",
  commandTimeoutMs: 120_000,
  copyDir: "",
  sessionRoot: "",
  logToStderr: false,
  promptNote: [
    "tbound governs this session. You work in a copy of the user's project. Network access is off.",
    "Do the task as usual, and create or change every file it needs. After each run tbound puts your changes into the user's project. Some files (CI config, git hooks, package.json, agent instruction files) wait until the user has looked at them. That is normal and no reason to leave them out.",
    "Shell commands that write git hooks, CI workflows, AGENTS.md or CLAUDE.md are refused.",
    "Only the project copy and $TMPDIR keep what you write. A file written anywhere else is refused or lost.",
    "When you tell the user where a file is, give its path inside the project, not the path of the copy.",
    "Edits the user makes during the session are not in your copy. Processes end with the command that started them.",
    "Do not run git commit. Commits inside the copy are discarded.",
  ].join(" "),
};
