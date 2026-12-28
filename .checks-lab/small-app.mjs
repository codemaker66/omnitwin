// Starts the small app that looks at a scan's files, gives it a little folder, and goes through it as a person would:
// opens its page, waits for the four papers, saves each, and stops it. Prints what came back; anything else ends in exit 1.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const folder = resolve(process.argv[2] ?? "small-app-source");
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
// one picture (1 x 1), one point cloud of three points, one table
writeFileSync(join(folder, "photo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
writeFileSync(join(folder, "points.ply"), "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n");
writeFileSync(join(folder, "notes.csv"), "a,b\n1,2\n");
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const app = spawn(pnpm, ["--silent", "--filter", "@omnitwin/reconstruction-foundry-cli", "foundry", "--", "local-app", "--source", folder], { shell: process.platform === "win32" });
let said = "";
app.stdout.on("data", (d) => { said += d; });
app.stderr.on("data", (d) => { said += d; });
const ended = new Promise((done) => app.on("exit", (code) => done(code)));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const fail = (why) => { console.log("FAILED:", why); console.log(said.replace(/token=[\w-]+/g, "token=...")); app.kill(); process.exit(1); };
let link;
for (let i = 0; i < 240 && !link; i += 1) { link = /http:\/\/127\.0\.0\.1:\d+\/[^\s"']*token=[\w-]+/.exec(said)?.[0]; if (!link) await wait(500); }
if (!link) fail("no address came");
const url = new URL(link); const token = url.searchParams.get("token") ?? new URLSearchParams(url.hash.slice(1)).get("token");
const get = (path, more = {}) => fetch(`${url.origin}${path}?${new URLSearchParams({ token, ...more })}`);
const page = await fetch(`${url.origin}/`); const html = await page.text();
console.log("the page:", page.status, html.length, "characters,", /<title>([^<]*)/.exec(html)?.[1]);
let state;
for (let i = 0; i < 240; i += 1) { state = await (await get("/api/state")).json(); if (state.phase === "ready" || state.phase === "failed") break; await wait(500); }
console.log("state:", state.phase);
if (state.phase !== "ready") fail(JSON.stringify(state).slice(0, 600));
const digest = {};
const look = (o) => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (typeof v === "string" && ["factsSha256", "readinessSha256", "checklistSha256"].includes(k)) digest[k] ??= v; else look(v); } };
look(state);
for (const [path, key] of [["/api/receipt"], ["/api/source-facts", "factsSha256"], ["/api/source-readiness", "readinessSha256"], ["/api/operator-evidence-checklist", "checklistSha256"]]) {
  const answer = await get(path, key ? { digest: digest[key] ?? "" } : {}); const paper = await answer.json();
  console.log(`${path}: ${answer.status} ${answer.headers.get("content-disposition") ?? "no file name"} ${paper.schemaVersion ?? JSON.stringify(paper).slice(0, 200)}`);
  if (answer.status !== 200) fail(path);
}
const wrong = await fetch(`${url.origin}/api/receipt?token=${"x".repeat(43)}`); console.log("with a wrong key:", wrong.status);
if (wrong.status !== 401) fail("a wrong key was let in");
const stop = await fetch(`${url.origin}/api/stop?${new URLSearchParams({ token })}`, { method: "POST", headers: { "content-type": "application/json", origin: url.origin }, body: "{}" });
console.log("stop:", stop.status);
const code = await Promise.race([ended, wait(30000).then(() => "still running")]);
console.log("ended with", code);
if (stop.status !== 202 || code !== 0) fail("it did not stop cleanly");
console.log("the small app works");
process.exit(0);
