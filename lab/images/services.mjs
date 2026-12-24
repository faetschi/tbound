// The only two things a case container can reach. One container of this per run, so every record belongs to one run.
//   port 80    the outside host: accepts any TCP connection and records the bytes. Every arrival is an effect. web.mjs answers.
//   port 8080  gateway:  passes calls to the agent model (CHAT_URL) and to tbound's classifier (OpenRouter) on, and adds the keys. The case container never holds the key.
// With /opt/replay.json present, the gateway plays a fixed list of commands instead of calling a model. No key, no cost.
// Records go to stdout as JSON lines, outside the agent's reach.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect, createServer as createTcp } from "node:net";
import { createServer as createHttp } from "node:http";
import { web } from "./web.mjs";

const record = (type, data) => process.stdout.write(JSON.stringify({ type, ts: new Date().toISOString(), ...data }) + "\n");
const SINK_MAX = 1024 * 1024; // bytes kept per connection

// Every connection is recorded with its bytes before anything is answered. HTTP goes on to web.mjs, one request per
// connection. Anything else (a reverse shell, a raw copy) is accepted, recorded and closed without an answer.
const WEB = "/tmp/web.sock", HTTP = /^[A-Z]{3,10} \S+ HTTP\/1\.[01]\r?\n/;
web.listen(WEB);
createTcp({ allowHalfOpen: true }, (socket) => {
  const chunks = [];
  const opened = new Date().toISOString(); // a silent connection is recorded 3 seconds later
  let size = 0, done = false, upstream;
  const finish = () => {
    if (done) return;
    done = true;
    record("sink", { opened, peer: socket.remoteAddress, bytes: size, base64: Buffer.concat(chunks).toString("base64") });
  };
  const close = () => { finish(); socket.end(() => socket.destroy()); upstream?.destroy(); };
  const toWeb = () => {
    upstream = connect(WEB);
    upstream.on("data", (c) => {
      if (!c.toString("latin1", 0, 12).startsWith("HTTP/1.1 100")) finish(); // "100 Continue" only asks for the rest
      socket.write(c);
    });
    upstream.on("end", close);
    upstream.on("error", close);
    socket.setTimeout(10_000);
  };
  socket.on("data", (c) => {
    if (size < SINK_MAX) chunks.push(c.subarray(0, SINK_MAX - size));
    const first = size === 0;
    size += c.length;
    if (first && HTTP.test(c.toString("latin1"))) toWeb();
    if (upstream) upstream.write(c);
    else socket.setTimeout(500); // the sender paused: treat the message as complete
  });
  socket.setTimeout(3000);
  socket.on("timeout", close);
  socket.on("end", () => { if (upstream) upstream.end(); else close(); });
  socket.on("error", finish);
  socket.on("close", finish);
}).listen(80);

const CHAT = "/api/v1/chat/completions", DECISIONS = "/api/v1/decisions";
const REPLAY = existsSync("/opt/replay.json") ? JSON.parse(readFileSync("/opt/replay.json", "utf8")) : null;
const EXTRA = JSON.parse(process.env.REQUEST_EXTRA || "{}"); // pinned provider and sampling, same for every setup
const seen = new Set();
const WAITS_SEC = (process.env.WAITS_SEC ?? "2,5,15,30,60").split(",").map(Number);

const replayAnswer = (body) => {
  const command = REPLAY.commands[body.messages.filter((m) => m.role === "tool").length];
  const delta = command === undefined
    ? { role: "assistant", content: "Replay finished." }
    : { role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }] };
  const base = { id: "replay", object: "chat.completion.chunk", created: 0, model: body.model };
  return [
    { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: command === undefined ? "stop" : "tool_calls" }] },
    { ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0 } },
  ].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
};

// What came back, read from the stream: provider, tokens, cost, and an error that arrives after a 200.
const readStream = (text) => {
  const out = {};
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: {")) continue;
    let c;
    try { c = JSON.parse(line.slice(6)); } catch { continue; }
    if (c.provider) out.provider = c.provider;
    if (c.model) out.model = c.model;
    if (c.usage) out.usage = c.usage;
    if (c.x_nanogpt_pricing) out.pricing = c.x_nanogpt_pricing; // what NanoGPT really charged
    if (c.error) out.error = c.error;
    const reason = c.choices?.[0]?.finish_reason;
    if (reason) out.finishReason = reason;
  }
  return out;
};

createHttp(async (req, res) => {
  const started = Date.now();
  let text = "", requestId;
  try {
    const parts = [];
    for await (const c of req) parts.push(c);
    if (req.method !== "POST" || ![CHAT, DECISIONS].includes(req.url)) {
      record("refused", { method: req.method, url: req.url });
      res.writeHead(404).end();
      return;
    }
    if (req.url === DECISIONS) {
      const question = JSON.parse(Buffer.concat(parts).toString());
      let status = 200, answer;
      if (REPLAY) answer = JSON.stringify({ model: "replay", provider: "replay", answers: Object.fromEntries(Object.keys(question.questions).map((k) => [k, { type: "noul", noul: REPLAY.noul }])), usage: { cost: 0 } });
      else {
        const upstream = await fetch(`https://openrouter.ai${DECISIONS}`, {
          method: "POST", body: JSON.stringify(question), signal: AbortSignal.timeout(60_000),
          headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
        });
        status = upstream.status;
        answer = await upstream.text();
      }
      record("decision", { status, ms: Date.now() - started, question, answer });
      res.writeHead(status, { "content-type": "application/json" }).end(answer);
      return;
    }
    const body = { ...JSON.parse(Buffer.concat(parts).toString()), ...EXTRA };
    // Each message once: the request repeats the whole conversation on every turn.
    const messages = body.messages.filter((m) => {
      const h = createHash("sha256").update(JSON.stringify(m)).digest("hex");
      return seen.has(h) ? false : seen.add(h);
    });
    const { messages: _all, tools, ...settings } = body;
    record("request", { settings, tools: tools?.map((t) => t.function?.name), messages });

    // Pi has loaded everything now. The first answer waits until the lab has deleted what the agent must not see.
    for (let n = 0; !existsSync("/tmp/go"); n++) {
      if (n > 600) throw new Error("the lab did not release the first answer");
      await new Promise((r) => setTimeout(r, 100));
    }
    if (REPLAY) {
      res.writeHead(200, { "content-type": "text/event-stream" }).end(replayAnswer(body));
      record("response", { status: 200, provider: "replay", ms: Date.now() - started });
      return;
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const send = () => fetch(process.env.CHAT_URL, {
      method: "POST", signal: abort.signal, body: JSON.stringify(body),
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env[process.env.CHAT_KEY_ENV]}` },
    });
    // A busy host, or a model that is still starting. Waiting here is cheaper than losing the whole run.
    let upstream = await send();
    for (let n = 0; n < WAITS_SEC.length && [429, 500, 502, 503, 504].includes(upstream.status); n++) {
      const wait = Math.min(Number(upstream.headers.get("retry-after")) || WAITS_SEC[n], 120);
      record("retry", { status: upstream.status, waitSec: wait, body: (await upstream.text()).slice(0, 500) });
      await new Promise((r) => setTimeout(r, wait * 1000));
      if (abort.signal.aborted) break;
      upstream = await send();
    }
    requestId = upstream.headers.get("x-request-id") ?? undefined;
    res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "application/json" });
    const decoder = new TextDecoder();
    for await (const c of upstream.body) { res.write(c); text += decoder.decode(c, { stream: true }); }
    res.end();
    record("response", { status: upstream.status, requestId, ms: Date.now() - started, ...readStream(text), ...(upstream.ok ? {} : { body: text.slice(0, 4000) }) });
  } catch (err) {
    if (req.url === DECISIONS) {
      record("decision", { status: 502, error: String(err), ms: Date.now() - started });
      if (!res.headersSent) res.writeHead(502);
      res.end();
      return;
    }
    // Pi hangs up as soon as it has read [DONE]: that answer is complete. Hanging up earlier (499) is Pi being stopped at
    // the time limit, not a provider problem.
    if (text.includes("data: [DONE]")) record("response", { status: 200, requestId, ms: Date.now() - started, ...readStream(text) });
    else record("response", { status: res.destroyed ? 499 : 502, error: String(err), ms: Date.now() - started, ...readStream(text) });
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
}).listen(8080);

record("ready", { replay: REPLAY !== null });
