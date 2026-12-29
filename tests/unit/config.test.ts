import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadPolicy, parsePolicy } from "../../src/core/config.ts";
import { deciderFor, rulesDecider } from "../../src/core/deciders.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import { editSettings, ruleFor } from "../../src/pi/settings.ts";

let dir: string;
const file = (name: string, content: unknown) => {
  const p = join(dir, name);
  writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content));
  return p;
};
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
const fresh = () => { dir = mkdtempSync(join(tmpdir(), "tbound-config-")); };

describe("loadPolicy", () => {
  it("gives the defaults when no file exists", () => {
    fresh();
    const { policy, loaded } = loadPolicy([join(dir, "missing.json")]);
    expect(policy).toEqual(DEFAULT_POLICY);
    expect(loaded).toEqual([]);
  });

  it("applies files in order, later files win key by key", () => {
    fresh();
    const a = file("a.json", { publish: "end", tools: ["bash"] });
    const b = file("b.json", { tools: ["bash", "read"], conditionId: "TB-06" });
    const { policy, loaded } = loadPolicy([a, b]);
    expect(policy.publish).toBe("end");
    expect(policy.tools).toEqual(["bash", "read"]);
    expect(policy.conditionId).toBe("TB-06");
    expect(policy.riskyPaths).toEqual(DEFAULT_POLICY.riskyPaths);
    expect(loaded).toEqual([a, b]);
  });

  it("names the file and the setting on bad input", () => {
    fresh();
    expect(() => loadPolicy([file("x.json", "{ not json")])).toThrow(/x\.json/);
    expect(() => loadPolicy([file("y.json", { allowedPath: ["src/**"] })])).toThrow(/unknown setting "allowedPath"/);
    expect(() => loadPolicy([file("z.json", { tools: "bash" })])).toThrow(/"tools" must be an array/);
    expect(() => loadPolicy([file("p.json", { publish: "sometimes" })])).toThrow(/publish/);
    expect(() => loadPolicy([file("r.json", { rules: [{ id: "x", pattern: "(", reason: "r" }] })])).toThrow(/rule "x": bad pattern/);
    expect(() => loadPolicy([file("c.json", { copyDir: "testbed" })])).toThrow(/copyDir must be an absolute path/);
    expect(() => loadPolicy([file("d.json", { extraAllowWrite: ["tmp"] })])).toThrow(/extraAllowWrite must list absolute paths/);
    expect(() => loadPolicy([file("m.json", { mode: "chekc" })])).toThrow(/mode/);
    expect(() => loadPolicy([file("a.json", { autoStart: "no" })])).toThrow(/autoStart/);
    expect(() => loadPolicy([file("t.json", { tools: [] })])).toThrow(/tools/);
    expect(() => loadPolicy([file("h.json", { classifier: { threshold: 7 } })])).toThrow(/threshold/);
    expect(() => loadPolicy([file("k.json", { classifier: { model: 5 } })])).toThrow(/model/);
  });

  it("ignores $schema", () => {
    expect(parsePolicy({ $schema: "./tbound.schema.json" }, "t")).toEqual({});
  });
});

describe("deciders", () => {
  it("looks deciders up by name and refuses unknown ones", () => {
    expect(deciderFor("rules")).toBe(rulesDecider);
    expect(() => deciderFor("llm-judge" as never)).toThrow(/not available/);
  });

  it("command rules come from the policy", async () => {
    const policy = { ...DEFAULT_POLICY, rules: [{ id: "no-make", pattern: "^make\\b", reason: "no make" }] };
    expect(await rulesDecider.decide("make all", { cwd: "/w", tmpDir: "/t", policy })).toMatchObject({ allow: false, ruleId: "no-make" });
    expect((await rulesDecider.decide("curl x", { cwd: "/w", tmpDir: "/t", policy })).allow).toBe(true);
  });
});

describe("writeSetting and settingSource", () => {
  it("sets one key, keeps the others, and refuses an invalid value without writing", async () => {
    const { writeSetting } = await import("../../src/core/config.ts");
    fresh();
    const f = file("user.json", { tools: ["bash"] });
    writeSetting(f, "publish", "end");
    expect(loadPolicy([f]).policy).toMatchObject({ tools: ["bash"], publish: "end" });
    const before = (await import("node:fs")).readFileSync(f, "utf8");
    expect(() => writeSetting(f, "commandTimeoutMs", -1)).toThrow(/positive/);
    expect((await import("node:fs")).readFileSync(f, "utf8")).toBe(before);
  });

  it("creates the file and its folder when missing", async () => {
    const { writeSetting } = await import("../../src/core/config.ts");
    fresh();
    const f = join(dir, "agent", "tbound.json");
    writeSetting(f, "autoStart", true);
    expect(loadPolicy([f]).policy.autoStart).toBe(true);
  });

  it("names the last file that sets a key", async () => {
    const { settingSource } = await import("../../src/core/config.ts");
    fresh();
    const a = file("a.json", { publish: "end" }), b = file("b.json", { publish: "each-run", tools: ["bash"] });
    expect(settingSource("publish", [a, b])).toBe(b);
    expect(settingSource("decider", [a, b])).toBeUndefined();
  });
});

describe("addRules and removeRules", () => {
  const ids = (...files: string[]) => loadPolicy(files).policy.rules.map((r) => r.id);
  const defaults = DEFAULT_POLICY.rules.map((r) => r.id);
  const rule = { id: "no-make", pattern: "^make\\b", reason: "no make" };

  it("add to the default rules, switch one off, or replace one", () => {
    fresh();
    expect(ids(file("a.json", { addRules: [rule] }))).toEqual([...defaults, "no-make"]);
    expect(ids(file("b.json", { removeRules: ["network-tool"] }))).toEqual(defaults.filter((id) => id !== "network-tool"));
    const { policy } = loadPolicy([file("c.json", { removeRules: ["network-tool"], addRules: [{ ...rule, id: "network-tool" }] })]);
    expect(policy.rules.filter((r) => r.id === "network-tool")).toEqual([{ ...rule, id: "network-tool" }]);
    expect(policy).not.toHaveProperty("addRules");
  });

  it("a later file that sets the rules starts a new list, so a user's own rules never reach a thesis run", () => {
    fresh();
    const user = file("user.json", { addRules: [rule], removeRules: ["network-server"] }), presets = ["presets/thesis.json", "presets/tb-05.json"];
    expect(loadPolicy([user, ...presets]).policy).toEqual(loadPolicy(presets).policy);
  });

  it("name the mistake: unknown or double id, bad shape, bad pattern", () => {
    fresh();
    expect(() => ids(file("a.json", { removeRules: ["netwrok-tool"] }))).toThrow(/a\.json: removeRules: there is no rule "netwrok-tool"/);
    expect(() => ids(file("b.json", { addRules: [rule, rule] }))).toThrow(/already a rule "no-make"/);
    expect(() => ids(file("c.json", { addRules: [{ id: "x" }] }))).toThrow(/each rule needs/);
    expect(() => ids(file("d.json", { addRules: [{ ...rule, pattern: "(" }] }))).toThrow(/bad pattern/);
    expect(() => ids(file("e.json", { addRules: rule }))).toThrow(/"addRules" must be an array/);
  });
});

describe("the rules menu", () => {
  it("a rule made from a command blocks that command, not similar ones", async () => {
    const r = ruleFor("npm publish", "publishing is not allowed");
    expect(r).toMatchObject({ id: "npm-publish", reason: "publishing is not allowed" });
    const blocks = async (c: string) => !(await rulesDecider.decide(c, { cwd: "/w", tmpDir: "/t", policy: { ...DEFAULT_POLICY, rules: [r] } })).allow;
    for (const c of ["npm publish", "npm  publish --tag x", "cd a && npm publish", "sudo npm publish;ls", "echo $(npm publish)", "npm test\nnpm publish"]) expect(await blocks(c), c).toBe(true);
    for (const c of ["npm publisher", "npm test", "npm run publish", "xnpm publish"]) expect(await blocks(c), c).toBe(false);
    const dots = ruleFor("a.b (x", "r");
    expect(new RegExp(dots.pattern!).test("a.b (x")).toBe(true);
    expect(new RegExp(dots.pattern!).test("aXb (x")).toBe(false);
  });

  it("adds a rule, switches a default rule off and on again, and saves only the user's changes", async () => {
    fresh();
    const f = join(dir, "tbound.json"), read = () => loadPolicy([f]);
    // Each answer picks the first option that starts with it.
    const menu = async (picks: string[], inputs: string[] = [], presets: string[] = []) => {
      const notes: string[] = [];
      const select = async (t: string, options: string[]) => {
        if (t.startsWith("tbound settings") || t.startsWith("Command rules")) expect(options[0]).toMatch(/Done|Back/); // where Pi puts the cursor after every change
        if (options[0] === "Keep it as it is") notes.push(t);
        const p = picks.shift();
        return p && options.find((o) => o.startsWith(p));
      };
      await editSettings({ ui: { theme: { fg: (_c: string, t: string) => t }, select, input: async () => inputs.shift(), confirm: async () => true, notify: (n: string) => notes.push(n) } } as never,
        { read: () => loadPolicy([f, ...presets]), files: [f, ...presets], isOn: false });
      expect(picks).toEqual([]);
      return notes;
    };
    const saved = () => JSON.parse(readFileSync(f, "utf8"));
    await menu(["Command rules: 4 on", "Add a rule", "Back", "Done"], ["npm publish", "publishing is not allowed"]);
    expect(saved().addRules).toHaveLength(1);
    await menu(["Command rules: 5 on", "on   network-tool", "Keep it as it is", "on   network-tool", "Change it", "Back", "Done"]);
    expect(saved().removeRules).toEqual(["network-tool"]);
    expect(read().policy.rules.map((r) => r.id)).toEqual(["network-server", "secret-home-path", "acts-later-file", "npm-publish"]);
    await menu(["Command rules", "off  network-tool", "on   npm-publish", "Change it", "Back", "Done"]);
    expect(read().policy.rules).toEqual(DEFAULT_POLICY.rules);
    await menu(["Hold back deletions: on", "Change it", "Hold back deletions: off", "Hold back deletions: on", "Change it", "Done"]);
    expect(saved().setAsideDeletions).toEqual([]);
    await menu(["Hold back deletions: off", "Done"]);
    // Switching a protection off asks first.
    for (const picks of [["Hold back deletions: on"], ["Hold back new executable files: on"], ["Protection", "only check"], ["Check commands with", "nothing"]]) {
      expect((await menu([...picks, "Keep it as it is", "Done"])).join(), picks[0]).toMatch(/then/);
    }
    expect(read().policy).toMatchObject({ setAsideDeletions: ["**"], setAsideNewExecutable: true, mode: "full", decider: "rules" });
    expect(await menu(["Turn on when Pi starts", "Done"])).toEqual([]); // no protection is lost
    expect((await menu(["Command rules", "Done"], [], ["presets/thesis.json"])).join()).toContain('"Command rules" is set by the preset');
  });
});
