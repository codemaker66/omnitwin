// What the first screen in index.html costs at every OTHER address that is served the same file: bytes on the line, and the milliseconds of the parser and the script, on the old phone's processor (6 times slower), turn about.
//   node cost.mjs --before=<built index.html> --after=<built index.html> [--goes=41]
// Two marks stand in the document itself, straight after <body> and straight before the app's place: what lies between them is the block and nothing else. Every other file is answered empty at once.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const goes = Number(args.goes ?? 41), html = { before: readFileSync(args.before, "utf8"), after: readFileSync(args.after, "utf8") };
const br = (s, q) => brotliCompressSync(Buffer.from(s), { params: { [constants.BROTLI_PARAM_QUALITY]: q, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(s) } }).length;
for (const [name, size] of [["plain", (s) => Buffer.byteLength(s)], ["gzip 6", (s) => gzipSync(s, { level: 6 }).length], ["brotli 4", (s) => br(s, 4)], ["brotli 5", (s) => br(s, 5)], ["brotli 11", (s) => br(s, 11)]]) { const a = size(html.before), b = size(html.after); console.log(`cost | index.html ${name}: ${a} -> ${b} bytes, ${b - a} more, ${Math.round((b - a) * 8 / 1600 * 10) / 10} ms of a 1.6 Mbit/s line`); }
const once = (text, mark, put) => { if (text.split(mark).length !== 2) throw new Error(`${mark} is not there exactly once`); return text.replace(mark, () => put); };
const marked = (text) => once(once(text, "<body>", "<body><script>window.__from=performance.now()</script>"), '<div id="root">', '<script>window.__to=performance.now()</script><div id="root">');
const page = { before: marked(html.before), after: marked(html.after) };
const browser = await chromium.launch({ channel: "chromium", headless: true });
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)], high = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length * 0.9)], two = (x) => Math.round(x * 100) / 100;
for (const address of ["/tour", "/login", "/"]) {
  const took = { before: [], after: [] }, whole = { before: [], after: [] };
  for (let go = 0; go < goes; go += 1) for (const what of go % 2 === 0 ? ["before", "after"] : ["after", "before"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, serviceWorkers: "block" }), tab = await context.newPage();
    await (await context.newCDPSession(tab)).send("Emulation.setCPUThrottlingRate", { rate: 6 });
    await tab.route("**/*", (route) => route.request().resourceType() === "document"
      ? route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }, body: page[what] })
      : route.fulfill({ status: 200, contentType: { script: "text/javascript", stylesheet: "text/css" }[route.request().resourceType()] ?? "text/plain", body: "" }));
    await tab.goto(`http://localhost:5799${address}`, { waitUntil: "domcontentloaded" });
    const t = await tab.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { block: window.__to - window.__from, whole: n.domInteractive - n.responseEnd, fine: crossOriginIsolated, left: document.querySelector("template") !== null, stands: document.getElementById("vv-front-door") !== null }; });
    if (t.left || t.stands !== (what === "after" && address === "/")) throw new Error(`${what} ${address}: ${JSON.stringify(t)}`);
    took[what].push(t.block); whole[what].push(t.whole); await context.close();
  }
  console.log(`cost | ${address}, processor 6 times slower, ${goes} goes each, middle / nine in ten: between the marks ${two(mid(took.before))} / ${two(high(took.before))} -> ${two(mid(took.after))} / ${two(high(took.after))} ms; whole document read ${two(mid(whole.before))} -> ${two(mid(whole.after))} ms`);
}
await browser.close();
