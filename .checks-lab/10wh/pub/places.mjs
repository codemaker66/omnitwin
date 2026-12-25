// The whole front page at its places, phone and desk, as it was and as it is: does anything differ?
import { createRequire } from "node:module";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const browser = await chromium.launch({ channel: "chromium", headless: true });
const eyes = await browser.newPage();
await fetch(`${args.after}/__go`); await fetch(`${args.after}/__break`);
const same = (a, b) => eyes.evaluate(async ([one, two]) => { const read = async (s) => { const p = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const c = new OffscreenCanvas(p.width, p.height).getContext("2d"); c.drawImage(p, 0, 0); return c.getImageData(0, 0, p.width, p.height).data; }; const [p, q] = [await read(one), await read(two)]; let n = p.length === q.length ? 0 : -1; if (n === 0) for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) n += 1; return n; }, [a.toString("base64"), b.toString("base64")]);
for (const [device, options] of Object.entries({ phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, desk: { viewport: { width: 1440, height: 900 } } })) {
  const shots = {};
  for (const what of ["before", "after", "again"]) {
    const context = await browser.newContext({ ...options, serviceWorkers: "block", reducedMotion: "reduce", locale: "en-GB", timezoneId: "Europe/London" }); const page = await context.newPage();
    await page.goto(`${args[what === "after" ? "after" : "before"]}/`, { waitUntil: "load" }); await page.waitForSelector("#root .rooms--resolved"); shots[what] = {};
    for (const [place, selector] of [["top", null], ["rail", ".rooms__rail"], ["rooms", ".rooms__capacitySection"], ["rates", ".fr-rates"], ["ask", "#enquire"], ["foot", "footer"]]) {
      if (selector !== null) await page.evaluate((s) => { document.querySelector(s).scrollIntoView({ block: "start", behavior: "instant" }); }, selector);
      await page.waitForTimeout(700); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await page.evaluate(() => Promise.all([...document.images].filter((i) => i.complete).map((i) => i.decode().catch(() => undefined))));
      shots[what][place] = await page.screenshot({ animations: "disabled" });
    }
    await context.close();
  }
  for (const place of Object.keys(shots.before)) console.log(`whole page | ${device} ${place} | pixels that differ: ${await same(shots.before[place], shots.after[place])} (the old site against itself: ${await same(shots.before[place], shots.again[place])})`);
}
await browser.close();
