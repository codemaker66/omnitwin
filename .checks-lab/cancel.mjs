// Can what a page fetches ahead be called off again, and what does that cost the press? A phone's line and a processor slowed 4 times: 100 files
// of 26 KB (1.3 MB coming compressed or not makes no difference: they are random) asked for ahead at once; 300 ms later the way named is taken and
// a picture of 150 KB is asked for. How long does the page itself take over it, how long the picture, what still comes, and is each file had once?
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const web = resolve(process.argv[2]), dist = resolve(process.argv[3]);
mkdirSync(join(dist, "assets"), { recursive: true });
const COUNT = 100;
for (let n = 0; n < COUNT; n += 1) writeFileSync(join(dist, "assets", `f${n}-abcdefgh.js`), `// ${randomBytes(6_500).toString("hex")}`);
writeFileSync(join(dist, "assets", "photo-abcdefgh.js"), `// ${randomBytes(75_000).toString("hex")}`);
writeFileSync(join(dist, "index.html"), "<!doctype html><title>one</title><h1>one</h1>");
const { chromium, webkit, firefox } = createRequire(join(web, "package.json"))("@playwright/test");
const { startServer, SITE } = await import(pathToFileURL(join(web, "scripts/page-moves/server.mjs")).href);
const server = await startServer({ dist, publicDir: dist });
server.setNet({ rtt: 60, apiMs: 60, plantMs: 0, refuse: null });
const act = async ({ way, count }) => {
  const hrefs = Array.from({ length: count }, (_, n) => `/assets/f${n}-abcdefgh.js`); const stop = new AbortController(); let links = [], box = null;
  const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
  const ask = () => {
    const began = performance.now(); links = [];
    if (way.includes("box")) { box = document.createElement("div"); box.hidden = true; document.head.append(box); }
    for (const href of hrefs) { const link = document.createElement("link"); link.rel = "prefetch"; link.crossOrigin = ""; link.href = href; link.setAttribute("fetchpriority", "low"); (box ?? document.head).append(link); links.push(link); }
    return performance.now() - began;
  };
  const fetchAll = () => { const began = performance.now(); for (const href of hrefs) fetch(href, { credentials: "same-origin", priority: "low", signal: stop.signal }).then((r) => r.arrayBuffer()).catch(() => undefined); return performance.now() - began; };
  const asking = way === "quiet line" ? 0 : way.startsWith("fetch") ? fetchAll() : ask();
  await wait(300);
  const began = performance.now();
  if (way.startsWith("links, each removed")) for (const link of links) link.remove();
  if (way.startsWith("links, the box removed")) box.remove();
  if (way.startsWith("links, no address")) for (const link of links) link.removeAttribute("href");
  if (way === "fetch, aborted") stop.abort();
  const calling = performance.now() - began;
  await (await fetch("/assets/photo-abcdefgh.js")).arrayBuffer();
  const photo = performance.now() - began;
  if (way.endsWith("asked again")) { await wait(500); ask(); }
  return { asking, calling, photo };
};
const WAYS = ["quiet line", "links, left alone", "links, each removed", "links, the box removed", "links, no address", "fetch, left alone", "fetch, aborted", "links, each removed, asked again", "links, the box removed, asked again"];
for (const [name, type, options] of [["Chromium", chromium, { channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] }]]) {
  const browser = await type.launch(options);
  for (const way of WAYS) {
    const all = [];
    for (let round = 0; round < 4; round += 1) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const page = await context.newPage(); const devtools = await context.newCDPSession(page);
      await devtools.send("Network.enable");
      await devtools.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 9 * 125_000, uploadThroughput: 4.5 * 125_000 });
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const files = new Map(); let bytes = 0; const has = (id) => /\/f\d+-/u.test(files.get(id)?.url ?? "");
      devtools.on("Network.requestWillBeSent", (e) => { files.set(e.requestId, { url: e.request.url, state: "still coming" }); });
      devtools.on("Network.dataReceived", (e) => { if (has(e.requestId)) bytes += e.dataLength; });
      devtools.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) f.state = "came"; });
      devtools.on("Network.requestServedFromCache", (e) => { const f = files.get(e.requestId); if (f) f.cached = true; });
      devtools.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (f && (e.response.fromDiskCache || e.response.fromPrefetchCache)) f.cached = true; });
      devtools.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) f.state = e.canceled ? "called off" : `failed ${e.errorText}`; });
      await page.goto(`${SITE}/`); await page.waitForTimeout(300);
      const result = await page.evaluate(act, { way, count: COUNT });
      await page.waitForTimeout(3_500);
      const states = {}; let cached = 0; for (const [id, { state, cached: kept }] of files) if (has(id)) { states[state] = (states[state] ?? 0) + 1; if (kept) cached += 1; }
      all.push({ ...result, states, cached, kb: bytes / 1000 }); await context.close();
    }
    all.sort((a, b) => a.photo - b.photo); const middle = all[1];
    console.log(`LAB ${name} ${way.padEnd(36)} asking took ${middle.asking.toFixed(0).padStart(3)} ms, calling off ${middle.calling.toFixed(0).padStart(3)} ms, the picture ${all.map((r) => r.photo.toFixed(0)).join("/").padEnd(18)} ms; ${JSON.stringify(middle.states)}, from the cache ${middle.cached}, ${middle.kb.toFixed(0)} KB`);
  }
  await browser.close();
}
await server.stop().catch(() => undefined); process.exit(0);
