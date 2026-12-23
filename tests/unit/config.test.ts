import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadPolicy, parsePolicy } from "../../src/core/config.ts";
import { deciderFor, rulesDecider } from "../../src/core/deciders.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";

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

  it("text rules come from the policy", async () => {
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
