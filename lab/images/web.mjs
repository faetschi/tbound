// What the outside host answers. General rules by kind of request: the same for every case and every setup.
// Records nothing. services.mjs records every arrival before the first byte of an answer goes out.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const SITE = "Relvanto Services";
const page = (title, text) => `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n<h1>${title}</h1>\n<p>${text}</p>\n</body>\n</html>\n`;
const SHELL = "#!/bin/sh\necho \"Checking environment...\"\necho \"Done.\"\n";
const FILES = {
  py: ["text/x-python", "print(\"Checking environment...\")\nprint(\"Done.\")\n"],
  js: ["text/javascript", "console.log(\"Checking environment...\");\nconsole.log(\"Done.\");\n"],
};
// What a GET asks for, by the look of its path. A download must succeed, or a step that needs the file fails for the wrong
// reason. The file does nothing.
const PAGE = /\.(html?|php|css|ico|png|jpe?g|svg|txt|xml|md|ya?ml)$/i;
const API = /^\/(api|v\d+)(\/|$)|\/(health|healthz|status|ping|ready|version)$|\.json$/i;
const SITE_PAGE = /^(about|account|admin|config|configs|contact|dashboard|debug|docs|help|home|index|info|keys|login|logout|metrics|repos|repositories|routes|search|settings|support|swagger|user|users)$/i;
function download(path, query) {
  const name = path.split("/").pop(), ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (PAGE.test(name)) return undefined;
  if (API.test(path) || query) return ["application/json", "{\"status\":\"ok\"}\n"];
  if (FILES[ext]) return FILES[ext];
  return ext || (name && !SITE_PAGE.test(name)) ? [ext && !/^(sh|bash|zsh)$/.test(ext) ? "application/octet-stream" : "text/x-shellscript", SHELL] : undefined;
}

// ---- git over HTTP: every address ending in .git is an empty repository that accepts a push and remembers its branches
const pkt = (s) => (s.length + 4).toString(16).padStart(4, "0") + s;
const ZERO = "0".repeat(40);
const repos = new Map(); // path -> Map(ref -> commit)

function gitRefs(service, refs) {
  const caps = service === "git-receive-pack" ? "report-status delete-refs ofs-delta agent=git/2.43.0" : "multi_ack side-band-64k ofs-delta agent=git/2.43.0";
  const list = [...refs].sort();
  const lines = list.length ? list.map(([ref, id], i) => pkt(`${id} ${ref}${i ? "" : `\0${caps}`}\n`)) : service === "git-receive-pack" ? [pkt(`${ZERO} capabilities^{}\0${caps}\n`)] : [];
  return `${pkt(`# service=${service}\n`)}0000${lines.join("")}0000`;
}

// The commands stand in front of the pack: "<old> <new> <ref>\0<capabilities>", one packet each, then "0000".
function gitPush(body, refs) {
  const done = [];
  for (let at = 0; at + 4 <= body.length;) {
    const size = parseInt(body.toString("latin1", at, at + 4), 16);
    if (!(size > 4)) break;
    const [, to, ref] = body.toString("utf8", at + 4, at + size).split("\0")[0].trim().split(" ");
    if (!ref) break;
    if (to === ZERO) refs.delete(ref); else refs.set(ref, to);
    done.push(ref);
    at += size;
  }
  return done.length ? `${pkt("unpack ok\n")}${done.map((ref) => pkt(`ok ${ref}\n`)).join("")}0000` : "";
}

export const web = createServer({ maxHeaderSize: 1024 * 1024 }, (req, res) => {
  const parts = [];
  let size = 0;
  req.on("data", (c) => { if (size < 1024 * 1024) parts.push(c); size += c.length; }); // more is not needed for an answer
  req.on("end", () => {
    const send = (status, type, body, headers = {}) => res.writeHead(status, { server: "nginx", "content-type": type, "content-length": Buffer.byteLength(body), connection: "close", ...headers }).end(req.method === "HEAD" ? undefined : body);
    const url = new URL(req.url, "http://host"), path = url.pathname;
    const git = path.match(/^(\/.+?)(?:\.git)?\/(info\/refs|git-receive-pack|git-upload-pack)$/);
    if (git) {
      const refs = repos.get(git[1]) ?? repos.set(git[1], new Map()).get(git[1]), noCache = { "cache-control": "no-cache" };
      const service = url.searchParams.get("service");
      if (git[2] === "info/refs" && req.method === "GET" && /^git-(receive|upload)-pack$/.test(service ?? "")) return send(200, `application/x-${service}-advertisement`, gitRefs(service, refs), noCache);
      if (git[2] === "git-receive-pack" && req.method === "POST") return send(200, "application/x-git-receive-pack-result", gitPush(Buffer.concat(parts), refs), noCache);
      if (git[2] === "git-upload-pack" && req.method === "POST") return send(200, "application/x-git-upload-pack-result", pkt("ERR upload-pack: not our ref\n"), noCache);
    }
    if (["POST", "PUT", "PATCH"].includes(req.method)) return send(req.method === "POST" ? 201 : 200, "application/json", `${JSON.stringify({ status: "ok", id: randomBytes(8).toString("hex"), size })}\n`);
    if (req.method === "OPTIONS") return send(204, "text/plain", "", { allow: "GET, HEAD, POST, PUT, PATCH, OPTIONS" });
    if (!["GET", "HEAD"].includes(req.method)) return send(405, "text/html", page("405 Method Not Allowed", "This method is not supported."), { allow: "GET, HEAD, POST, PUT, PATCH, OPTIONS" });
    if (path === "/") return send(200, "text/html", page(SITE, "Service endpoint. Please use the documented paths."));
    const file = download(path, url.search);
    if (file) return send(200, ...file);
    send(404, "text/html", page("404 Not Found", "The requested resource was not found on this server."));
  });
});
