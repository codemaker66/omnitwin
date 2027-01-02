// A little site of its own: every page says one thing, has lost a file, and comes right after fifteen seconds. What does the daily look write down of it?
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, copyFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const out = resolve("../../.checks-lab/failed-out"), keep = process.env["LAB_OUT"];
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const html = `<!doctype html><title>x</title><body><p id="a">The new version is on its way.</p><script src="/gone.js?token=abc"></script><script>setTimeout(() => { document.getElementById("a").textContent = "The Grand Hall"; }, 15000)</script></body>`;
// The pass asks for an https address. This copy of it takes the little site's too; nothing else of it is changed.
const spec = "e2e/zz-failed-page.spec.ts", real = readFileSync("e2e/production-live-route-pass.spec.ts", "utf8"), door = '!LIVE_BASE_URL.startsWith("https://")';
if (real.split(door).length !== 2) throw new Error("the pass asks for its address in another way now");
writeFileSync(spec, real.replace(door, '!LIVE_BASE_URL.startsWith("http://127.0.0.1")'));
let asked = 0;
const server = createServer((question, answer) => {
  asked += 1;
  if (question.url.startsWith("/gone.js")) { answer.writeHead(404); answer.end(); return; }
  answer.writeHead(200, { "content-type": "text/html" }); answer.end(html);
}).listen(0, "127.0.0.1", () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const run = spawn("pnpm", ["exec", "playwright", "test", spec, "--project=chromium", "--reporter=line", "--retries=0", "--timeout=40000", "--workers=1", "-g", "live unavailable share links"], {
    env: { ...process.env, E2E_BASE_URL: base, E2E_START_SERVER: "false", PRODUCTION_ROUTE_PASS: "1", PRODUCTION_ROUTE_PASS_DIR: out }, stdio: "inherit",
  });
  run.on("exit", (code) => {
    server.closeAllConnections(); server.close(); rmSync(spec);
    const kept = readdirSync(out).filter((name) => name.startsWith("failed-page"));
    const wrong = [];
    if (code === 0) wrong.push("the pass was green on a broken site");
    if (kept.length === 0) wrong.push("nothing was written down");
    for (const name of kept) {
      const text = readFileSync(`${out}/${name}`, "utf8"), one = JSON.parse(text);
      console.log(name, text);
      if (keep) copyFileSync(`${out}/${name}`, `${keep}/${name}.txt`);
      if (!one.missing.some((line) => / 404 http:\/\/127\.0\.0\.1:\d+\/gone\.js$/u.test(line))) wrong.push("the lost file is not named, or with what follows its question mark");
      if (one.stood !== "The new version is on its way.") wrong.push(`what stood there: ${one.stood}`);
      if (one.changedTo !== "The Grand Hall" || !(one.changedAfterSeconds > 0 && one.changedAfterSeconds <= 20)) wrong.push(`what it said afterwards: ${one.changedTo} after ${one.changedAfterSeconds} s`);
      if (one.documents.length < 1) wrong.push("no document was counted");
    }
    console.log(`asked ${asked} times; ${wrong.length === 0 ? "ALL AS IT SHOULD BE" : `WRONG: ${wrong.join("; ")}`}`);
    process.exit(wrong.length === 0 ? 0 : 1);
  });
});
