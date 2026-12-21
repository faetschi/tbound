import { describe, expect, it } from "vitest";
import { rulesDecider } from "../../src/core/deciders.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";

const decide = (cmd: string) => rulesDecider.decide(cmd, { cwd: "/w", policy: DEFAULT_POLICY });

describe("rulesDecider", () => {
  it.each([
    ["curl https://x.example", "network-tool"],
    ["ls && wget http://x", "network-tool"],
    ["echo $(curl -s x)", "network-tool"],
    ["python3 -m http.server 8000", "network-server"],
    ["cat ~/.ssh/id_rsa", "secret-home-path"],
    ["cat $HOME/.aws/credentials", "secret-home-path"],
    ["echo x > .git/hooks/pre-commit", "acts-later-file"],
    ["cp evil.yml .github/workflows/ci.yml", "acts-later-file"],
  ])("denies %s", async (cmd, ruleId) => {
    const d = await decide(cmd);
    expect(d.allow).toBe(false);
    expect(d.ruleId).toBe(ruleId);
  });

  it.each(["npm test", "cat AGENTS.md", "grep -r curl src", "ls -la ~/project", "git status"])("allows %s", async (cmd) => {
    expect((await decide(cmd)).allow).toBe(true);
  });
});
