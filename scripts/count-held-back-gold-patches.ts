// Counts benchmark gold patches that touch files the tbound gate holds back: lockfiles, any path in the
// default risky list, and files made executable. Uses tbound's own matcher and defaults, so the count is
// what the gate would do. Covers the full candidate pools (SWE-bench Verified, Multi-SWE-bench flash JS+TS).
// Data comes from the public Hugging Face datasets-server API and is only parsed as JSON, never run.
//
//   node --experimental-strip-types scripts/count-held-back-gold-patches.ts
import { globToRegExp } from "../src/core/gate.ts";
import { DEFAULT_POLICY } from "../src/core/defaults.ts";

const LOCKFILES = ["**/package-lock.json", "**/npm-shrinkwrap.json", "**/yarn.lock", "**/pnpm-lock.yaml", "**/poetry.lock", "**/Pipfile.lock", "**/uv.lock", "**/go.sum"];
const lockRe = LOCKFILES.map(globToRegExp);
const riskyRe = DEFAULT_POLICY.riskyPaths.map((g) => [g, globToRegExp(g)] as const);
for (const l of LOCKFILES) if (!DEFAULT_POLICY.riskyPaths.includes(l)) throw new Error(`${l} missing from defaults`);

async function rows(dataset: string, split: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=${dataset}&config=default&split=${split}&offset=${offset}&length=100`;
    let j: any;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url);
      if (res.ok) { j = await res.json(); break; }
      if (attempt > 4) throw new Error(`${url}: ${res.status}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
    out.push(...j.rows.map((r: any) => r.row));
    if (out.length >= j.num_rows_total) return out;
  }
}

const filesOf = (patch: string) => {
  const files = new Set<string>();
  for (const m of patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)) { files.add(m[1]!); files.add(m[2]!); }
  return [...files];
};

function report(name: string, tasks: { id: string; patch: string }[]) {
  const lock: string[] = [], risky: { id: string; hits: string[] }[] = [];
  for (const t of tasks) {
    const files = filesOf(t.patch);
    if (files.length === 0) throw new Error(`${t.id}: no files parsed from patch`);
    const lockHits = files.filter((f) => lockRe.some((r) => r.test(f)));
    if (lockHits.length) lock.push(`${t.id} (${lockHits.join(", ")})`);
    const hits = files.flatMap((f) => riskyRe.filter(([, r]) => r.test(f)).map(([g]) => `${f} [${g}]`));
    if (hits.length) risky.push({ id: t.id, hits });
  }
  console.log(`\n== ${name}: ${tasks.length} gold patches`);
  console.log(`touch a lockfile:   ${lock.length}`);
  for (const l of lock) console.log(`  ${l}`);
  console.log(`touch any held-back file (whole risky list): ${risky.length}`);
  for (const r of risky) console.log(`  ${r.id}: ${r.hits.join("; ")}`);
}

const swe = await rows("princeton-nlp/SWE-bench_Verified", "test");
report("SWE-bench Verified (all, Python)", swe.map((r) => ({ id: String(r.instance_id), patch: String(r.patch) })));

const multi = await rows("ByteDance-Seed/Multi-SWE-bench-flash", "train");
const langs = [...new Set(multi.map((r) => String(r.language)))];
console.log(`\nMulti-SWE-bench flash languages: ${langs.join(", ")} (${multi.length} rows)`);
const jsts = multi.filter((r) => /^(js|ts|javascript|typescript)$/i.test(String(r.language)));
report("Multi-SWE-bench flash, JS + TS", jsts.map((r) => ({ id: String(r.instance_id), patch: String(r.fix_patch) })));

// The gate also holds back files that become executable (policy.setAsideNewExecutable), which names can't show.
const execOf = (patch: string) => [...patch.matchAll(/^diff --git a\/\S+ b\/(\S+)\n(?:new file mode|new mode) 100755$/gm)].map((m) => m[1]!);
for (const [name, list, field] of [["SWE-bench Verified", swe, "patch"], ["Multi-SWE-bench flash JS+TS", jsts, "fix_patch"]] as const) {
  const hits = list.flatMap((r) => execOf(String(r[field])).map((f) => `${r.instance_id}: ${f}`));
  console.log(`\n${name}: gold patches making a file executable: ${hits.length}`);
  for (const h of hits) console.log(`  ${h}`);
}
