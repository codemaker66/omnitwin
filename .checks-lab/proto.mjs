// The live front door on a line that is really narrow: which protocol, and what each file waited for, from a press on About while the
// planner's files are on their way. Read only: no other host can be reached.
import { chromium } from "@playwright/test";
const SITE = "https://venviewer.com";
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE venviewer.com, EXCLUDE clerk.venviewer.com"] });
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
for (let n = 0; n < Number(process.argv[2] ?? 3); n += 1) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" });
  const page = await context.newPage(); const devtools = await context.newCDPSession(page); await devtools.send("Network.enable");
  const files = new Map(); let zero = 0;
  devtools.on("Network.requestWillBeSent", (e) => { if (zero === 0) zero = e.timestamp; files.set(e.requestId, { name: e.request.url.replace(/^.*\//u, ""), from: e.timestamp - zero, priority: e.request.initialPriority, kb: 0 }); });
  devtools.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (f) { f.protocol = e.response.protocol; f.first = e.timestamp - zero; f.fromCache = e.response.fromDiskCache || e.response.fromPrefetchCache; } });
  devtools.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) { f.to = e.timestamp - zero; f.kb = e.encodedDataLength / 1000; } });
  devtools.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) { f.to = e.timestamp - zero; f.failed = e.errorText; } });
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`${SITE}/`, { waitUntil: "commit" });
  const ahead = () => [...files.values()].filter((f) => /^(three|EditorPage|three-webgpu|BlueprintPage)-/u.test(f.name));
  for (let i = 0; i < 1500 && ahead().length < 3; i += 1) await sleep(10);
  await sleep(150);
  const pressed = [...files.values()].reduce((m, f) => Math.max(m, f.from), 0);
  const link = page.locator('a[href="/fresh"]').first(); await link.scrollIntoViewIfNeeded().catch(() => undefined); await link.tap();
  await sleep(5_000);
  const all = [...files.values()], after = all.filter((f) => f.from > pressed || (f.to ?? Infinity) > pressed);
  console.log(`LAB visit ${n + 1}: protocols ${[...new Set(all.map((f) => f.protocol))].join(", ")}; at the press ${all.filter((f) => f.from <= pressed && (f.to ?? Infinity) > pressed).length} files under way`);
  for (const f of after.filter((f) => /webp|avif|jpg|three|Editor/u.test(f.name)).sort((a, b) => a.from - b.from).slice(0, 14))
    console.log(`LAB   ${((f.from - pressed) * 1000).toFixed(0).padStart(6)} asked ${((f.first - pressed) * 1000).toFixed(0).padStart(6)} begins ${((f.to - pressed) * 1000).toFixed(0).padStart(6)} there  ${f.priority.padEnd(8)} ${f.kb.toFixed(0).padStart(4)} KB ${f.protocol} ${f.name}${f.failed ? ` ${f.failed}` : ""}`);
  await context.close();
}
await browser.close();
