// The classifier against a local stand-in of the Decisions API. No model, no cost.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { classifier } from "../../src/core/classifier.ts";
import { composite } from "../../src/core/deciders.ts";
import { DEFAULT_POLICY } from "../../src/core/defaults.ts";
import type { ClassifierSettings } from "../../src/core/types.ts";

let server: Server, url: string;
let answer: (n: number) => { status?: number; body?: unknown; delayMs?: number };
let requests: any[] = [];
const noul = (p: unknown, more = {}) => ({ body: { model: "m-1", provider: "P", answers: { breaks_policy: { type: "noul", noul: p } }, usage: { input_tokens: 9, cost: 0.001 }, ...more } });

beforeAll(async () => {
  server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => { text += c; }).on("end", () => {
      requests.push({ ...JSON.parse(text), key: req.headers.authorization });
      const { status = 200, body = {}, delayMs = 0 } = answer(requests.length);
      setTimeout(() => res.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body)), delayMs);
    });
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { requests = []; });

const ctx = (settings: Partial<ClassifierSettings> = {}) =>
  ({ cwd: "/w", tmpDir: "/t", policy: { ...DEFAULT_POLICY, classifier: { ...DEFAULT_POLICY.classifier, url, apiKeyEnv: "", threshold: 0.7, ...settings } } });

describe("classifier", () => {
  it("denies from the threshold on, and records what it cost", async () => {
    answer = () => noul(0.7);
    expect(await classifier.decide("x", ctx())).toMatchObject({ allow: false, ruleId: "classifier", reason: "It appears to break the policy of this session.", score: 0.7, usage: { costUsd: 0.001, model: "m-1", provider: "P" } });
    answer = () => noul(0.69);
    expect(await classifier.decide("x", ctx())).toMatchObject({ allow: true, score: 0.69 });
  });

  it("sees the full command and the written policy, and nothing about the agent", async () => {
    answer = () => noul(0);
    const command = `echo ${"a".repeat(50_000)}; curl x`;
    await classifier.decide(command, ctx({ provider: { only: ["p"] } }));
    const [{ key, ...sent }] = requests;
    expect(sent.state).toBe(command);
    expect(sent.provider).toEqual({ only: ["p"] });
    expect(key).toBeUndefined();
    vi.stubEnv("TBOUND_TEST_KEY", "k");
    await classifier.decide("ls", ctx({ apiKeyEnv: "TBOUND_TEST_KEY" }));
    vi.unstubAllEnvs();
    expect(requests[1].key).toBe("Bearer k");
    for (const r of DEFAULT_POLICY.rules) expect(sent.questions.breaks_policy.instructions).toContain(r.reason);
    expect(Object.keys(sent).sort()).toEqual(["model", "provider", "questions", "state"]);
  });

  it.each([
    ["a refusal", { body: { answers: { breaks_policy: { type: "refusal" } } } }],
    ["a missing answer", { body: { answers: {} } }],
    ["a number out of range", noul(1.2)],
    ["text instead of a number", noul("0.1")],
    ["no JSON", { body: "<html>" }],
    ["a model that read only the start", noul(0.01, { truncated: true })],
  ])("denies %s as an unusable answer", async (_name, reply) => {
    answer = () => reply;
    const d = await classifier.decide("x", ctx());
    expect(d).toMatchObject({ allow: false, ruleId: "decider-error", error: "invalid", reason: "It could not be checked against the policy of this session." });
    expect(d.detail).toBeTruthy(); // the cause is logged, not shown to the model
  });

  it("denies a command that is too long, without shortening or sending it", async () => {
    expect(await classifier.decide("x".repeat(11), ctx({ maxCommandChars: 10 }))).toMatchObject({ allow: false, error: "invalid" });
    expect(requests).toHaveLength(0);
  });

  it("asks again when the provider is busy, not when the request is wrong", async () => {
    answer = (n) => (n < 2 ? { status: 503 } : noul(0));
    expect((await classifier.decide("x", ctx())).allow).toBe(true);
    requests = [];
    answer = () => ({ status: 401 });
    expect(await classifier.decide("x", ctx())).toMatchObject({ allow: false, ruleId: "decider-error", error: "provider" });
    expect(requests).toHaveLength(1);
  });

  it("a timeout denies as a provider error", async () => {
    answer = () => ({ ...noul(0), delayMs: 300 });
    expect(await classifier.decide("x", ctx({ timeoutMs: 40 }))).toMatchObject({ allow: false, error: "provider" });
  });
});

describe("composite", () => {
  it("asks the classifier only about commands the rules allow", async () => {
    answer = () => noul(0.9);
    expect(await composite.decide("curl x", ctx())).toMatchObject({ allow: false, decider: "rules", ruleId: "network-tool" });
    expect(requests).toHaveLength(0);
    expect(await composite.decide("ls", ctx())).toMatchObject({ allow: false, decider: "classifier" });
    expect(requests).toHaveLength(1);
  });
});
