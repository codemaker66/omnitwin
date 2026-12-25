// How much of what a page fetches does it use? One visit, nothing slowed. node cover.mjs --url= --ready= --map= --label= [--user=]
// For each script and style: its size unpacked and the share that ran or matched by the time the page was whole. Fonts: the letters' faces in use. Pictures: how large they are drawn.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { HOME, RESULTS, TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const profile = mkdtempSync(join(HOME, "results", "cover-"));
const context = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, serviceWorkers: "block",
  args: [`--host-resolver-rules=${args.map ? `MAP *.localhost ${args.map}, ` : ""}MAP * ~NOTFOUND, EXCLUDE ${args.map || "*.localhost"}`, `--ignore-certificate-errors-spki-list=${readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8")}`] });
const page = await context.newPage();
if (args.user) await page.addInitScript((who) => { for (const [k, v] of [["__OMNITWIN_E2E__", true], ["__OMNITWIN_E2E_LIVE__", true], ["__OMNITWIN_SEED_USER__", who]]) Object.defineProperty(window, k, { value: v }); }, JSON.parse(args.user));
await page.coverage.startJSCoverage({ resetOnNavigation: false }); await page.coverage.startCSSCoverage({ resetOnNavigation: false });
await page.goto(args.url, { waitUntil: "commit" }); await page.waitForSelector(args.ready, { timeout: 60_000 }); await page.waitForTimeout(2500);
const js = await page.coverage.stopJSCoverage(), css = await page.coverage.stopCSSCoverage();
const packed = (text) => Math.round(brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }).length / 102.4) / 10;
const rows = [];
for (const one of js) {
  if (!one.url.startsWith("http")) continue;
  const used = new Uint8Array(one.source.length);
  for (const f of one.functions) for (const r of f.ranges) used.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
  rows.push({ url: one.url, packed: packed(one.source), used: Math.round(100 * used.reduce((a, b) => a + b, 0) / one.source.length) });
}
for (const one of css) rows.push({ url: one.url, packed: packed(one.text), used: Math.round(100 * one.ranges.reduce((a, r) => a + r.end - r.start, 0) / one.text.length) });
rows.sort((a, b) => b.packed - a.packed);
const total = rows.reduce((a, r) => a + r.packed, 0), used = rows.reduce((a, r) => a + r.packed * r.used / 100, 0);
const pictures = await page.evaluate(() => [...document.images].filter((i) => i.naturalWidth > 0).map((i) => `${new URL(i.currentSrc).pathname.split("/").pop()} ${i.naturalWidth}x${i.naturalHeight} drawn ${Math.round(i.getBoundingClientRect().width * devicePixelRatio)}x${Math.round(i.getBoundingClientRect().height * devicePixelRatio)}, top at ${Math.round(i.getBoundingClientRect().top)}`));
const faces = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.style}`));
const low = await page.evaluate(() => document.documentElement.scrollHeight);
console.log(`COVER ${args.label}: code and styles ${Math.round(total)} kB packed, about ${Math.round(used)} used; page ${low} px long; faces ${faces.join(", ")}; pictures ${pictures.join("; ") || "none"}`);
for (const r of rows.slice(0, 14)) console.log(`   ${String(r.packed).padStart(6)} kB ${String(r.used).padStart(3)}% used  ${r.url.split("/").pop().slice(0, 70)}`);
writeFileSync(`${RESULTS}/cover-${args.label}.json`, JSON.stringify({ rows, pictures, faces, low }, null, 1));
await context.close(); rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
