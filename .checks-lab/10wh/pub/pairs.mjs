// The first screen with today's photograph and with a lighter cut of it, at full size, to be laid side by side.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
mkdirSync(args.out, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", headless: true });
for (const [device, cut, options] of [["phone", "hero.avif", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }], ["desk", "hero-desk.avif", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }], ["desk-2x", "hero-desk.avif", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }]]) for (const what of ["today", "lighter"]) {
  const context = await browser.newContext({ ...options, reducedMotion: "reduce", serviceWorkers: "block", locale: "en-GB" }); const page = await context.newPage(); let given = 0;
  if (what === "lighter") await page.route("**/grand-hall-room-1535.webp", (route) => { given += 1; return route.fulfill({ contentType: "image/avif", body: readFileSync(`${args.cuts}/${cut}`) }); });
  await page.goto(`${args.site}/`, { waitUntil: "load" }); await page.waitForSelector("#root .rooms--resolved"); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await page.waitForTimeout(900);
  const drawn = await page.evaluate(async () => { const i = document.querySelector("img.rooms__heroPoster"); await i.decode(); return `${i.currentSrc.split("/").pop()} ${i.naturalWidth}x${i.naturalHeight}`; });
  await page.screenshot({ path: `${args.out}/${device}-${what}.png`, animations: "disabled" }); console.log(`pair | ${device} ${what} | ${drawn}${what === "lighter" ? `, the lighter cut given ${given} times` : ""}`); await context.close();
}
await browser.close();
