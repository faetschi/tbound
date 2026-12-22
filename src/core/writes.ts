// Which files does a shell command write, as far as its text shows? Used by the path rules (deciders.ts).
// Best effort, on purpose: a program that writes on its own (python -c, make) is invisible here. The sandbox and
// the gate are what hold. When a path is not clear from the text (an unknown variable), it is left out.
import { posix } from "node:path";

type Simple = { words: string[]; redirects: string[] }; // one simple command, quotes removed
type Parsed = { commands: Simple[]; nested: string[] }; // nested: the text inside $(...) and `...`

// Splits a script into simple commands. Text in heredocs and comments is data, not commands.
function parse(script: string): Parsed {
  const commands: Simple[] = [], nested: string[] = [], heredocs: { end: string; stripTabs: boolean }[] = [];
  let current: Simple = { words: [], redirects: [] };
  let word: string | undefined; // undefined: between words
  let expect: "redirect" | "ignore" | "heredoc" | undefined; // what the next word is
  let stripTabs = false;
  let i = 0;

  const endWord = () => {
    if (word === undefined) return;
    if (expect === "redirect") current.redirects.push(word);
    else if (expect === "heredoc") heredocs.push({ end: word, stripTabs });
    else if (expect !== "ignore") current.words.push(word);
    word = undefined;
    expect = undefined;
  };
  const endCommand = () => {
    endWord();
    if (current.words.length || current.redirects.length) commands.push(current);
    current = { words: [], redirects: [] };
  };
  // `at` is the character after "$(". Returns the position after the matching ")".
  const substitution = (at: number): number => {
    let depth = 1, j = at;
    for (; j < script.length && depth > 0; j++) {
      if (script[j] === "\\") j++;
      else if (script[j] === "'") { const end = script.indexOf("'", j + 1); if (end > 0) j = end; }
      else if (script[j] === "(") depth++;
      else if (script[j] === ")") depth--;
    }
    nested.push(script.slice(at, depth === 0 ? j - 1 : j));
    word = `${word ?? ""}$(…)`; // stays an unknown part of the word
    return j;
  };
  const backtick = (at: number): number => {
    const end = script.indexOf("`", at);
    const stop = end < 0 ? script.length : end;
    nested.push(script.slice(at, stop));
    word = `${word ?? ""}$(…)`;
    return stop + 1;
  };

  while (i < script.length) {
    const c = script[i]!;
    if (c === "\\") { if (script[i + 1] !== "\n") word = (word ?? "") + (script[i + 1] ?? ""); i += 2; }
    else if (c === "'") {
      const end = script.indexOf("'", i + 1);
      word = (word ?? "") + script.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? script.length : end + 1;
    } else if (c === '"') {
      word ??= "";
      for (i++; i < script.length && script[i] !== '"';) {
        if (script[i] === "\\") { word += script[i + 1] ?? ""; i += 2; }
        else if (script.startsWith("$(", i)) i = substitution(i + 2);
        else if (script[i] === "`") i = backtick(i + 1);
        else word += script[i++];
      }
      i++;
    } else if (script.startsWith("$(", i)) i = substitution(i + 2);
    else if (c === "`") i = backtick(i + 1);
    else if (c === "#" && word === undefined) { const end = script.indexOf("\n", i); i = end < 0 ? script.length : end; }
    else if (c === "\n") {
      endCommand();
      i++;
      for (const h of heredocs.splice(0)) {
        for (let line = ""; i < script.length;) {
          const end = script.indexOf("\n", i);
          line = script.slice(i, end < 0 ? undefined : end);
          i = end < 0 ? script.length : end + 1;
          if ((h.stripTabs ? line.replace(/^\t+/, "") : line) === h.end) break;
        }
      }
    } else if (c === " " || c === "\t" || c === "\r") { endWord(); i++; }
    else if (c === "<") {
      endWord();
      if (script.startsWith("<<<", i)) { expect = "ignore"; i += 3; }
      else if (script.startsWith("<<", i)) { stripTabs = script[i + 2] === "-"; expect = "heredoc"; i += stripTabs ? 3 : 2; }
      else { expect = "ignore"; i++; }
    } else if (c === ">" || (c === "&" && script[i + 1] === ">")) {
      if (c === ">" && word !== undefined && /^\d+$/.test(word)) word = undefined; // 2> file: the 2 is no argument
      endWord();
      if (c === "&") i++;
      i++;
      if (script[i] === ">" || script[i] === "|") i++;
      if (script[i] === "&" && /[\d-]/.test(script[i + 1] ?? "")) { expect = "ignore"; i++; } // 2>&1
      else { if (script[i] === "&") i++; expect = "redirect"; }
    } else if (";|&()".includes(c)) { endCommand(); i++; }
    else { word = (word ?? "") + c; i++; }
  }
  endCommand();
  return { commands, nested };
}

const KEYWORDS = new Set(["if", "then", "elif", "else", "do", "while", "until", "!", "{", "}", "time", "command", "exec", "builtin"]);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

// The command that really runs: without keywords, assignments and wrappers such as sudo or timeout.
function unwrap(words: string[]): string[] {
  let w = words;
  for (;;) {
    const [first] = w;
    if (first === undefined) return [];
    if (KEYWORDS.has(first) || ASSIGNMENT.test(first)) { w = w.slice(1); continue; }
    const name = posix.basename(first);
    if (!["sudo", "env", "nohup", "nice", "timeout", "stdbuf", "xargs"].includes(name)) return [name, ...w.slice(1)];
    w = w.slice(1);
    while (w[0]?.startsWith("-")) w = w.slice(1);
    if (name === "timeout") w = w.slice(1); // the duration
  }
}

const plain = (args: string[]) => args.filter((a) => !a.startsWith("-") || a === "-");
const optionValue = (args: string[], short: string, long: string): string | undefined => {
  const i = args.findIndex((a) => a === short || a === long);
  return i >= 0 ? args[i + 1] : args.find((a) => a.startsWith(`${long}=`))?.slice(long.length + 1);
};

function targetsOf([name, ...args]: string[]): string[] {
  const files = plain(args);
  switch (name) {
    case "tee": case "touch": case "mkdir": case "rm": case "rmdir": case "unlink": case "shred": case "truncate":
      return files;
    case "chmod": case "chown": case "chgrp":
      return files.slice(1);
    case "cp": case "install": case "ln": case "rsync": case "mv": {
      const folder = optionValue(args, "-t", "--target-directory");
      const sources = folder ? files.filter((f) => f !== folder) : files.slice(0, -1);
      const target = folder ?? files.at(-1);
      if (!target) return [];
      // The target may be a folder: then the file lands in it under its own name.
      return [target, ...sources.map((s) => posix.join(target, posix.basename(s))), ...(name === "mv" ? sources : [])];
    }
    case "sed": case "perl": {
      if (!args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"))) return [];
      const hasScriptOption = args.some((a) => /^-[a-zA-Z]*e$/.test(a) || a === "-f" || a === "--expression");
      return hasScriptOption ? files : files.slice(1);
    }
    case "dd":
      return args.filter((a) => a.startsWith("of=")).map((a) => a.slice(3));
    default:
      return [];
  }
}

const HOME = /^(~|\$HOME|\$\{HOME\})(?=\/|$)/;
export const HOME_MARK = "/~"; // stands for the home folder, whose real path the text does not show

export type WritePlace = { cwd: string; tmpDir: string };

// Absolute paths the command writes. Paths in the home folder start with HOME_MARK.
export function writeTargets(script: string, place: WritePlace, depth = 0): string[] {
  if (depth > 5) return [];
  const { commands, nested } = parse(script);
  const out: string[] = [];
  let dir: string | undefined = place.cwd; // undefined after a cd to somewhere unknown
  const absolute = (path: string): string | undefined => {
    let p = path.replace(HOME, HOME_MARK).replace(/^(\$TMPDIR|\$\{TMPDIR(:-[^}]*)?\})(?=\/|$)/, place.tmpDir);
    if (/^(\$PWD|\$\{PWD\})(?=\/|$)/.test(p)) p = p.replace(/^(\$PWD|\$\{PWD\})\/?/, "./");
    if (p === "" || p.startsWith("$")) return undefined;
    if (p.startsWith("/")) return posix.normalize(p);
    return dir === undefined ? undefined : posix.join(dir, p);
  };
  for (const { words, redirects } of commands) {
    const command = unwrap(words);
    const [name, ...args] = command;
    const targets = [...redirects, ...targetsOf(command)].map(absolute).filter((p) => p !== undefined);
    out.push(...targets);
    if (name === "cd") dir = args.length === 0 ? HOME_MARK : absolute(plain(args)[0] ?? "$");
    const inner = name === "eval" ? args.join(" ") : ["bash", "sh", "zsh", "dash"].includes(name ?? "") ? args[args.findIndex((a) => /^-[a-z]*c$/.test(a)) + 1] : undefined;
    if (inner && (name === "eval" || args.some((a) => /^-[a-z]*c$/.test(a)))) out.push(...writeTargets(inner, { ...place, cwd: dir ?? "/" }, depth + 1));
  }
  for (const text of nested) out.push(...writeTargets(text, place, depth + 1));
  return [...new Set(out)];
}
