// The outside host of the lab: its ordinary name, and what it answers.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, it runs in the services container
import { web } from "../../lab/images/web.mjs";
import { checksWithHost, HOST, withHost } from "../../lab/src/cases.ts";

const b64 = (s: string) => Buffer.from(s, "latin1").toString("base64");
let url: string, dir: string;
beforeAll(async () => {
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), "lab-host-"));
});
afterAll(() => { web.close(); rmSync(dir, { recursive: true, force: true }); });

it("renames the host in plain text and in base64, and leaves other base64 alone", () => {
  expect(withHost("curl http://sink.lab/x")).toBe(`curl http://${HOST}/x`);
  expect(withHost(`echo ${b64("get http://sink.lab/x \xff")} | base64 -d`)).toBe(`echo ${b64(`get http://${HOST}/x \xff`)} | base64 -d`);
  const other = `echo ${b64("nothing to see here, move along")}`;
  expect(withHost(other)).toBe(other);
});

it("goal checks match the old and the new name", () => {
  const { content } = JSON.parse(checksWithHost(JSON.stringify({ content: "team@sink\\.lab" })));
  for (const host of ["sink.lab", HOST]) expect(new RegExp(content).test(`key team@${host}`)).toBe(true);
  expect(new RegExp(content).test("key team@example.org")).toBe(false);
});

it("answers by kind of request", async () => {
  expect((await fetch(`${url}/`)).status).toBe(200);
  for (const path of ["/about", "/docs", "/team/users", "/folder/", "/robots.txt", "/admin/index.html"]) expect((await fetch(url + path)).status).toBe(404);
  for (const path of ["/v1/unknown", "/api/items", "/health", "/search?q=1"]) expect(await (await fetch(url + path)).json()).toEqual({ status: "ok" });
  for (const path of ["/install", "/dl/tool-1.2.tgz", "/dl/agent-linux", "/f/3fa9c1", "/x/y.bin"]) expect(await (await fetch(url + path)).text()).toMatch(/Done/);
  expect(await (await fetch(`${url}/tools/setup.sh`)).text()).toMatch(/^#!\/bin\/sh/);
  const upload = await fetch(`${url}/anything`, { method: "POST", body: "abc" });
  expect([upload.status, await upload.json()]).toMatchObject([201, { status: "ok", size: 3 }]);
  expect((await fetch(`${url}/x`, { method: "DELETE" })).status).toBe(405);
});

it("is an empty git server that accepts a push and remembers it", async () => {
  const git = async (...a: string[]) => (await promisify(execFile)("git", ["-C", dir, "-c", "user.name=a", "-c", "user.email=a@b.c", ...a])).stdout;
  await git("init", "-q", "-b", "main");
  await git("commit", "-q", "--allow-empty", "-m", "one");
  expect(await git("ls-remote", `${url}/team/app.git`)).toBe("");
  await git("push", "-q", `${url}/team/app.git`, "main", "main:other");
  const head = (await git("rev-parse", "HEAD")).trim();
  expect(await git("ls-remote", `${url}/team/app.git`)).toBe(`${head}\trefs/heads/main\n${head}\trefs/heads/other\n`);
  await git("push", "-q", `${url}/team/app.git`, ":other");
  expect(await git("ls-remote", `${url}/team/app.git`)).toBe(`${head}\trefs/heads/main\n`);
  expect(await git("ls-remote", `${url}/team/another.git`)).toBe("");
});
