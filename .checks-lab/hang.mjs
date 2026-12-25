// A page whose files never come: after 25 s the sign offers "Try again". Pressed by a mouse, a finger and the keyboard, it has to load the page that was asked for. node hang.mjs <built site> <folder>
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const web = resolve(".");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const { startServer, SITE } = await import(pathToFileURL(join(web, "scripts/page-moves/server.mjs")).href);
const [dist, OUT] = process.argv.slice(2).map((p) => resolve(p)); mkdirSync(OUT, { recursive: true });
const server = await startServer({ dist, publicDir: join(web, "public") });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] });
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const WAYS = {
  mouse: { view: { viewport: { width: 1440, height: 900 } }, press: async (page, box) => { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); } },
  finger: { view: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, press: async (page, box) => { await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); } },
  keyboard: { view: { viewport: { width: 1440, height: 900 } }, press: async (page) => { await page.getByRole("button", { name: "Try again" }).focus(); await page.keyboard.press("Enter"); } },
};
let bad = 0;
// Side by side, each in a browser context of its own: each waits 25 s.
await Promise.all(Object.entries(WAYS).map(async ([how, { view, press }]) => {
  server.setNet({ rtt: 5, apiMs: 10, plantMs: 0, refuse: null });
  const context = await browser.newContext(view), page = await context.newPage(); page.setDefaultTimeout(12_000);
  let silent = false; const asked = [];
  // Files that begin and never answer, as on a line that died: held here, and let go as failed when the page is left.
  await page.route(/\/assets\/.*\.(js|css)$/u, async (route) => { if (!silent) { await route.continue(); return; } asked.push(route); });
  try {
    await page.goto(`${SITE}/`); const link = page.locator('.rooms__footLegal a[href*="privacy"]').first(); await link.waitFor(); await sleep(300);
    silent = true; await link.scrollIntoViewIfNeeded(); await link.click();
    const pressedAt = Date.now(), key = page.getByRole("button", { name: "Try again" });
    await page.getByText("Opening the page…").waitFor(); const said = Date.now() - pressedAt;
    await key.waitFor({ timeout: 30_000 }); const offered = Date.now() - pressedAt;
    const box = await key.boundingBox(); if (box === null) throw new Error("the key has no place on the screen");
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 80) ?? "nothing", [box.x + box.width / 2, box.y + box.height / 2]);
    await page.screenshot({ path: join(OUT, `hang-${how}-offered.png`) });
    silent = false; const heldBack = asked.length;
    await press(page, box); const from = Date.now();
    await page.getByRole("heading", { level: 1, name: "Privacy Policy" }).waitFor({ timeout: 20_000 });
    await page.screenshot({ path: join(OUT, `hang-${how}-tried-again.png`) });
    const loads = await page.evaluate(() => performance.getEntriesByType("navigation").map((one) => one.type));
    console.log(`${how}: "Opening the page…" after ${said} ms; "Try again" after ${offered} ms, ${Math.round(box.width)} by ${Math.round(box.height)}, on top there: ${top}; ${heldBack} files held back; pressed, and the page's own heading stood ${Date.now() - from} ms later at ${page.url().slice(SITE.length)} (${loads.join()})`);
  } catch (error) { bad += 1; console.log(`${how}: WRONG ${String(error)}`); await page.screenshot({ path: join(OUT, `hang-${how}-wrong.png`) }).catch(() => undefined); }
  await context.close();
}));
await browser.close(); await server.close?.();
console.log(bad === 0 ? "as it should be" : `${bad} of 3 wrong`); process.exit(bad === 0 ? 0 : 1);
