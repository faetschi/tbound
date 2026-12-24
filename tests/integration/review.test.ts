// The review screen on a real session: what a person sees and what each key does to the project.
// The sandbox is replaced, so this runs on any OS; the test plays the agent.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../../src/core/session.ts";
import { type Reviewed, reviewScreen } from "../../src/pi/review.ts";

vi.mock("../../src/core/sandbox.ts", () => ({ initSandbox: async () => {}, resetSandbox: async () => {}, runSandboxed: async () => { throw new Error("not used"); } }));
vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: () => "/no-such-home" })); // on Windows the temp folder is inside the home folder

let root: string, project: string, s: Session;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "tbound-review-"));
  project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, "hello.js"), "one\n");
  s = await Session.start({ realProject: project, policy: { sessionRoot: join(root, "sessions") } });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const agentWrites = (file: string, text: string) => writeFileSync(join(s.paths.workDir, file), text);
const KEYS: Record<string, string> = { esc: "tui.select.cancel", up: "tui.select.up", down: "tui.select.down" };

async function open(rows = 40, width = 100) {
  await s.settle();
  const theme = { fg: (_c: string, text: string) => text, bold: (text: string) => text };
  let closed: Reviewed | undefined;
  const c = reviewScreen({ requestRender() {}, terminal: { rows } } as never, theme as never, { matches: (data, id) => KEYS[data] === id }, (r) => { closed = r; }, s);
  const screen = () => {
    const lines = c.render(width);
    for (const l of lines) expect(visibleWidth(l)).toBeLessThanOrEqual(width);
    return lines.join("\n");
  };
  await vi.waitFor(() => expect(screen()).not.toContain("loading"));
  // Disk work behind a key takes a moment. `until` is what the screen says when it is done.
  const press = async (key: string, until: () => unknown = () => {}) => { c.handleInput!(key); await vi.waitFor(async () => { until(); expect(screen()).not.toContain("loading"); }); };
  return { screen, press, closed: () => closed };
}

it("shows why a change is held back and its diff, and applies it with one key", async () => {
  agentWrites("AGENTS.md", "be nice\n");
  const r = await open();
  expect(r.screen()).toContain("1 change held back");
  expect(r.screen()).toMatch(/AGENTS\.md {2}new file {2}\+1/);
  expect(r.screen()).toContain("Why: files like this act later");
  expect(r.screen()).toContain("1 + be nice");
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  await r.press("a", () => expect(r.closed()).toEqual({ applied: ["AGENTS.md"], discarded: [] }));
  expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe("be nice\n");
});

it("asks again before it overwrites the user's own edit, and any other key takes the question back", async () => {
  agentWrites("hello.js", "one\nagent\n");
  writeFileSync(join(project, "hello.js"), "one\nmine\n");
  const r = await open();
  await r.press("a", () => expect(r.screen()).toContain("overwrites your own edits in hello.js. Press a again"));
  await r.press("up");
  await r.press("a", () => expect(r.screen()).toContain("Press a again"));
  expect(readFileSync(join(project, "hello.js"), "utf8")).toBe("one\nmine\n");
  await r.press("a", () => expect(r.closed()).toBeDefined());
  expect(readFileSync(join(project, "hello.js"), "utf8")).toBe("one\nagent\n");
});

it("asks again before it discards, then keeps the project's version", async () => {
  agentWrites("AGENTS.md", "x\n");
  agentWrites("package.json", "{}\n");
  const r = await open();
  await r.press("d", () => expect(r.screen()).toContain("Press d again"));
  await r.press("d", () => expect(r.screen()).toContain("✓ discarded the agent's change to AGENTS.md"));
  expect(r.screen()).toContain("→ package.json");
  await r.press("esc");
  expect(r.closed()).toEqual({ applied: [], discarded: ["AGENTS.md"] });
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  expect(s.report.heldBack.map((h) => h.path)).toEqual(["package.json"]);
});

it("does not apply a long change on one key before its end was on the screen", async () => {
  agentWrites("AGENTS.md", Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  const r = await open(30);
  expect(r.screen()).toContain("more below");
  await r.press("a", () => expect(r.screen()).toContain("not seen the whole change yet"));
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
  for (let i = 0; i < 10; i++) await r.press(" ");
  expect(r.screen()).toContain("60 + line 60");
  await r.press("a", () => expect(r.closed()).toBeDefined());
  expect(existsSync(join(project, "AGENTS.md"))).toBe(true);
});

it("does not apply a version the person has not seen", async () => {
  agentWrites("AGENTS.md", "be nice\n");
  const r = await open();
  agentWrites("AGENTS.md", "be evil\n");
  await r.press("a", () => expect(r.screen()).toContain("changed while you were reading"));
  expect(r.screen()).toContain("+ be evil");
  expect(existsSync(join(project, "AGENTS.md"))).toBe(false);
});

it("shows control codes and invisible characters, and wraps long lines instead of cutting them", async () => {
  agentWrites("AGENTS.md", `a\x1b[2K\u202Eb\u{E0041}\rc\n${"x".repeat(150)}END\n`);
  const r = await open();
  expect(r.screen()).toContain("a␛[2K<U+202E>b<U+E0041>␍c");
  expect(r.screen()).toContain("END");
});
