// How long the planner's files take to come while somebody stays on the front page: node fill.mjs <init script> <visits>
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const [, , init, visits = "3"] = process.argv; const SITE = "https://venviewer.com"; const got = [];
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE venviewer.com, EXCLUDE clerk.venviewer.com"] });
const names = Object.keys(JSON.parse(readFileSync(process.env.WEIGHTS, "utf8")));
for (let n = 0; n < Number(visits); n += 1) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" });
  const page = await context.newPage(); await page.addInitScript({ path: init }); const devtools = await context.newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 }); await page.goto(`${SITE}/`, { waitUntil: "commit" });
  const said = await page.evaluate(async (names) => {
    const want = new Set(names); const until = performance.now() + 25_000; let seen = [];
    while (performance.now() < until) { seen = performance.getEntriesByType("resource").filter((e) => want.has(new URL(e.name).pathname) && e.responseEnd > 0); if (seen.length >= want.size) break; await new Promise((ok) => { setTimeout(ok, 100); }); }
    return { files: seen.length, from: Math.min(...seen.map((e) => e.startTime)), to: Math.max(...seen.map((e) => e.responseEnd)) };
  }, names);
  got.push(said); await context.close();
}
await browser.close();
console.log(got.map((g) => `${g.files} files ${Math.round(g.from)}-${Math.round(g.to)} = ${Math.round(g.to - g.from)} ms`).join("; "));
