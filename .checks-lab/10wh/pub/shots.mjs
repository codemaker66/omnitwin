// The same places of the front door, at full size, from each of the sites given: do they look the same? node shots.mjs --out=<folder> <name>=<address> ...
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { HOME, TREE } from "../bench/home.mjs";
const out = process.argv.find((a) => a.startsWith("--out=")).slice(6); mkdirSync(out, { recursive: true });
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const spki = existsSync(`${HOME}/bench/cert/spki.txt`) ? readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8") : "";
const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki}`] });
const PLACES = { front: [["top", null], ["rooms", ".rooms__capacitySection"], ["rates", ".fr-rates"], ["ask", "#enquire"]], fresh: [["top", null], ["foot", ".fr-motto"]] };
for (const one of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  const [name, url] = [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)];
  for (const [device, options] of Object.entries({ phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, office: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } })) {
    if (name.includes("light") && device === "office" && !name.startsWith("fresh")) continue; // its photograph is cut for a phone
    const context = await browser.newContext({ ...options, serviceWorkers: "block", reducedMotion: "reduce", locale: "en-GB", timezoneId: "Europe/London" });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#root:not([data-standing]) .rooms--resolved, .fr-hero h1") !== null);
    for (const [place, selector] of PLACES[name.startsWith("fresh") ? "fresh" : "front"]) {
      if (selector !== null) await page.evaluate((s) => { document.querySelector(s).scrollIntoView({ block: "start", behavior: "instant" }); }, selector);
      await page.waitForTimeout(700);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.evaluate(() => Promise.all([...document.images].filter((i) => i.complete).map((i) => i.decode().catch(() => undefined))));
      await page.screenshot({ path: `${out}/${name}-${device}-${place}.png`, animations: "disabled" });
    }
    await context.close();
  }
}
await browser.close();
