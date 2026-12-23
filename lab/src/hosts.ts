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
