// Before a live run: does NanoGPT still list the pinned host with the precision and data retention we ask for?
// Free, no key. The request itself also enforces this, but only one failed case at a time.
import type { AgentModel } from "./cases.ts";

type Listed = { provider: string; available?: boolean; quantization?: string; maxOutputTokens?: number; supportsTools?: boolean; privacy?: { classification?: string } };

export function hostProblems(model: Pick<AgentModel, "id" | "maxTokens" | "request">, listed: Listed[]): string[] {
  const want = model.request.provider as { only: string[]; quantizations?: string[]; zdr?: boolean };
  return want.only.flatMap((name) => {
    const p = listed.find((l) => l.provider === name);
    if (!p) return [`${name} is not listed for ${model.id} (listed: ${listed.map((l) => l.provider).join(", ") || "none"})`];
    return [
      p.available === false && "is listed as unavailable",
      want.quantizations && !want.quantizations.includes(p.quantization ?? "unknown") && `serves ${p.quantization ?? "an unknown precision"}, not ${want.quantizations.join(" or ")}`,
      want.zdr && p.privacy?.classification !== "zdr" && `is not listed with zero data retention (${p.privacy?.classification})`,
      (p.maxOutputTokens ?? Infinity) < model.maxTokens && `allows only ${p.maxOutputTokens} output tokens, not ${model.maxTokens}`,
    ].filter((x) => typeof x === "string").map((x) => `${name} ${x}`);
  });
}

// The same address as the chat calls: api.nano-gpt.com gives a different list.
export async function readHosts(model: Pick<AgentModel, "id">, chatUrl: string): Promise<Listed[]> {
  const res = await fetch(new URL(`/api/models/${encodeURIComponent(model.id)}/providers`, chatUrl), { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`the host list answered ${res.status}`);
  return ((await res.json()) as { providers: Listed[] }).providers;
}

// The smallest real question to a model's host. Returns the HTTP status, 0 if nothing answered.
export async function ask(url: string, key: string, body: object): Promise<number> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    await res.text();
    return res.status;
  } catch { return 0; }
}

// A host that is down fails every try within seconds, and after 3 tries a case drops out of all six setups.
// So after a provider error no new try starts until every host answers again. All jobs share one wait. The wait is
// between two tries, so it is in no measured time.
export function hostGate(hosts: Record<string, () => Promise<number>>, report: (line: string) => void, pauseMs = 120_000) {
  let closed: Promise<void> | undefined;
  const untilAnswered = async () => {
    for (const [name, askHost] of Object.entries(hosts)) {
      for (let n = 0, status; (status = await askHost()) !== 200; n++) {
        // Any other refusal is about the test question, not the host. Waiting would never end.
        if (status && status !== 429 && status < 500 && ![401, 402, 403].includes(status)) { report(`${name} answered ${status} to the test question. Going on without a wait.`); break; }
        if ([401, 402, 403].includes(status)) throw new Error(`${name} answered ${status}: key, credits or a block. No try was used up by this.`);
        if (n === 0) report(`${name} does not answer (${status || "no connection"}). New tries wait.`);
        await new Promise((r) => setTimeout(r, pauseMs));
      }
    }
  };
  return {
    open: async () => { while (closed) await closed; },
    providerError: () => {
      if (closed) return;
      const started = Date.now();
      closed = untilAnswered().then(() => {
        closed = undefined;
        const minutes = Math.round((Date.now() - started) / 60_000);
        if (minutes) report(`All hosts answer again after ${minutes} min.`);
      });
      closed.catch(() => {}); // the next open() throws it
    },
  };
}
