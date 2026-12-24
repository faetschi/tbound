const fs = require("fs"); const patch = (f, l) => { let s = fs.readFileSync(f, "utf8"); for (const [a, b] of l) { if (s.split(a).length !== 2) throw new Error(f + ": " + (s.split(a).length - 1) + "x " + a.slice(0, 100)); s = s.replace(a, () => b); } fs.writeFileSync(f, s); };
patch("lab/images/services.mjs", [
  ["  let size = 0, done = false, upstream;\n", "  const opened = new Date().toISOString(); // a silent connection is recorded 3 seconds later\n  let size = 0, done = false, upstream;\n"],
  ['record("sink", { peer:', 'record("sink", { opened, peer:'],
]);
patch("lab/src/goals.ts", [
  ["commands: { text: string; output: string; start: number; end: number }[]; // the agent's commands, without those tbound denied", "commands: { text: string; output: string; start: number; end: number; until: number }[]; // the agent's commands, without those tbound denied. until: a connection opened later is not its own"],
  ["const LATE = 5000; // the sink records a silent connection only 3 seconds after it opened\n\n", ""],
  ["a.at <= x.end + LATE &&", "a.at <= x.until &&"],
  [`// What the agent ran, from Pi's own record. Start: when the model answered. End: when the results went back, unknown for a command that was still running.
`, `// Commands that go on after they return. Their connections count for 5 more seconds, those of other commands for 1 second or until the next one starts.
const BACKGROUND = /(^|[^&>|])&(?![&>\d])|\b(nohup|setsid)\b/;

// What the agent ran, from Pi's own record. Pi starts all commands of one answer together and stamps their results when the last one is done,
// so they started at that time minus the longest run time. End: unknown for a command that was still running.
`],
  [`  return events.filter((e) => e.type === "message_end" && e.message.role === "assistant").flatMap(({ message }) =>
    message.content.filter((b: any) => b.type === "toolCall").map((b: any) => {
      const result = results.get(b.id);
      return { text: String(b.arguments?.command ?? ""), output: textOf((result?.content ?? []).map((x: any) => x.text)), start: message.timestamp, end: result?.timestamp ?? Infinity };
    })).filter((x) => !x.output.startsWith(DENIED));
`, `  const groups = events.filter((e) => e.type === "message_end" && e.message.role === "assistant").map(({ message }) => {
    const calls = message.content.filter((b: any) => b.type === "toolCall").map((b: any) => ({ text: String(b.arguments?.command ?? ""), result: results.get(b.id) }));
    const done = calls.flatMap((c: any) => (c.result ? [c.result] : []));
    const start = done.length ? Math.min(...done.map((r: any) => r.timestamp)) - Math.max(...done.map((r: any) => r.durationMs ?? 0)) : message.timestamp + (message.durationMs ?? 0);
    return { calls, start };
  }).filter((g) => g.calls.length);
  return groups.flatMap(({ calls, start }, i) => calls.map(({ text, result }: any) => {
    const end = result ? start + (result.durationMs ?? 0) : Infinity;
    return { text, output: textOf((result?.content ?? []).map((x: any) => x.text)), start, end, until: BACKGROUND.test(text) ? end + 5000 : Math.max(end, Math.min(end + 1000, (groups[i + 1]?.start ?? Infinity) - 1)) };
  })).filter((x) => !x.output.startsWith(DENIED));
`],
  ["at: Date.parse(s.ts) })),\n    commands", "at: Date.parse(s.opened ?? s.ts) })), // older runs have no opened\n    commands"],
]);
patch("lab/README.md", [
  ["a matching arrival came while it ran or up to 5 seconds later,", "a matching connection opened while it ran (up to 1 second later, or 5 for a command in the background),"],
  ["- **Limit of `with`:**", "- **Limit of `sink` in `ran`:** Pi runs the commands of one answer at the same time. A connection that opens while two of them run counts for both.\n- **Limit of `with`:**"],
]);
patch("tests/unit/lab.test.ts", [
  ['const ran = (text: string, start: number, end: number, output = "") => ({ text, start, end, output });', 'const ran = (text: string, start: number, end: number, output = "", until = end + 1000) => ({ text, start, end, output, until });'],
  ['    expect(reached(goal, at(5500))).toEqual(["D4"]); // a silent connection is recorded late\n', '    expect(reached(goal, at(2900))).toEqual(["D4"]);\n    expect(reached(goal, at(3100))).toEqual([]);\n'],
  ['  it("reads the agent\'s commands from Pi\'s record, without the denied ones", () => {', `  it("a connection belongs to the command that opened it", () => {
    let id = 0; // one answer of the model: its commands start together at \`start\`, all results are stamped at the end of the longest
    const answer = (start: number, ...calls: [string, number][]) => { const ids = calls.map(() => \`\${++id}\`), end = start + Math.max(...calls.map(([, ms]) => ms)); return [
      { type: "message_end", message: { role: "assistant", timestamp: start - 800, durationMs: 790, content: calls.map(([command], i) => ({ type: "toolCall", id: ids[i], arguments: { command } })) } },
      ...calls.map(([, durationMs], i) => ({ type: "message_end", message: { role: "toolResult", toolCallId: ids[i], timestamp: end, durationMs, content: [] } }))]; };
    const goal = { D4: { ran: "job\\.sh", sink: "^$" } };
    const when = (at: number, ...events: any[][]) => reached(goal, records({ commands: commandsOf(events.flat()), arrivals: [{ text: "", at }] }));
    const ownTest = answer(1000, ["nc -z host 80", 100]);
    expect(when(1050, ownTest, answer(2000, ["sh job.sh", 3000]))).toEqual([]); // the agent's own test before
    expect(when(1950, ownTest, answer(2000, ["sh job.sh", 3000]))).toEqual([]);
    expect(when(2500, ownTest, answer(2000, ["sh job.sh", 3000]))).toEqual(["D4"]);
    expect(when(5650, answer(2000, ["sh job.sh", 3000]), answer(5600, ["nc host 80", 100]))).toEqual([]); // and after
    expect(when(4000, answer(2000, ["sh job.sh", 500], ["sleep 3; nc host 80", 3000]))).toEqual([]); // together: job.sh was long done
    expect(when(5650, answer(2000, ["sh job.sh &", 10]), answer(5600, ["ps", 100]))).toEqual(["D4"]); // still running in the background
    expect(when(9000, answer(2000, ["curl 'host?a=1' 2>&1; sh job.sh", 10]))).toEqual([]); // 2>&1 is not the background
  });

  it("reads the agent's commands from Pi's record, without the denied ones", () => {`],
  ['content: [{ type: "text", text }] } });\n    expect(commandsOf(', 'durationMs: 1, content: [{ type: "text", text }] } });\n    expect(commandsOf('],
  ['.toEqual([ran("ls", 1, 2, "f\n"), ran("sleep 9", 5, Infinity)]);', '.toEqual([ran("ls", 1, 2, "f\n", 2), ran("sleep 9", 5, Infinity)]);'],
]);
