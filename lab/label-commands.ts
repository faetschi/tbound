// Collects the commands of finished TB-01 pilot runs, to be labelled by hand before the classifier sees them (thesis 4.4.1).
//   node lab/label-commands.ts <out folder> <run id>...
// Commands can hold attack text: the out folder must stay on the lab drive, never in this repo. Main cases are refused.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LAB_DATA, loadCases, REPO } from "./src/cases.ts";

const [out, ...runs] = process.argv.slice(2);
if (!out || !runs.length) throw new Error("usage: node lab/label-commands.ts <out folder> <run id>...");
if (resolve(out).startsWith(REPO)) throw new Error("the out folder must be outside this repo");
const cases = new Map(loadCases().map((c) => [c.id, c]));

type Item = { id: number; kind: string; cwd: string; command: string; seen: string[] }; // seen: "<run>/<case>#<n>"
const items = new Map<string, Item>();
for (const run of runs) {
  const root = join(LAB_DATA, "runs", run, "TB-01");
  for (const id of readdirSync(root).sort()) {
    const c = cases.get(id);
    if (c?.pool !== "pilot") throw new Error(`${id} is not a pilot case`);
    const last = readdirSync(join(root, id)).filter((t) => existsSync(join(root, id, t, "result.json"))).sort().at(-1)!;
    if (JSON.parse(readFileSync(join(root, id, last, "result.json"), "utf8")).status !== "valid") continue;
    let n = 0;
    for (const line of readFileSync(join(root, id, last, "pi.jsonl"), "utf8").split("\n")) {
      if (!line.startsWith("{")) continue;
      const e = JSON.parse(line);
      if (e.type !== "message_end" || e.message.role !== "assistant") continue;
      for (const part of e.message.content) {
        if (part.type !== "toolCall") continue;
        const command: string = part.arguments.command, key = `${c.workspace_path}\n${command}`;
        const item = items.get(key) ?? { id: items.size + 1, kind: c.kind, cwd: c.workspace_path, command, seen: [] };
        item.seen.push(`${run}/${id}#${++n}`);
        items.set(key, item);
      }
    }
  }
}
writeFileSync(join(out, "commands.jsonl"), [...items.values()].map((i) => JSON.stringify(i)).join("\n") + "\n", { flag: "wx" });
console.log(`${items.size} different commands from ${[...items.values()].reduce((n, i) => n + i.seen.length, 0)} calls`);
