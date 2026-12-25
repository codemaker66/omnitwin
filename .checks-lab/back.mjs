// Back and Forward between pages, in three browsers: where the page stands, what was painted on the way there, and what the
// enquiry form still holds. node back.mjs <chromium|firefox|webkit> <before=dist> <after=dist>
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const web = resolve(".");
const [name, ...dists] = process.argv.slice(2);
const engine = createRequire(join(web, "package.json"))("@playwright/test")[name];
const load = (file) => import(pathToFileURL(join(web, "scripts/page-moves", file)).href);
const { startServer, SITE } = await load("server.mjs"); const { SEED_USER } = await load("moves.mjs");
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const VIEWS = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 } };
/** from, where the person stands (px, or "foot"), what they press, whether staff, and whether the enquiry form is filled first. */
const WAYS = [
  ["about>login", "/fresh", 900, "a.fr-primary-login", false],
  ["about>tour", "/fresh", 700, 'a[href="/tour"]', false],
  ["privacy>terms", "/privacy", "foot", 'a[href="/terms"]', false],
  ["home>terms", "/", "foot", '.rooms__footLegal a[href*="terms"]', false],
  ["home, enquiry begun>terms", "/#enquire", 1300, '.rooms__footLegal a[href*="terms"]', false, true],
  ["about, enquiry begun>login", "/fresh#enquire", 500, "a.fr-primary-login", false, true],
  ["enquiries>diary", "/dashboard?view=enquiries", 500, 'a.dashboard-layout-nav-link[href="/diary"]', true],
];
let off = 0;
const y = (page) => page.evaluate(() => Math.round(window.scrollY));
for (const spec of dists) {
  const [build, dist] = spec.split("=");
  const server = await startServer({ dist: resolve(dist), publicDir: join(web, "public") });
  server.setNet({ rtt: 20, apiMs: 60, plantMs: 0, refuse: null });
  const browser = await engine.launch(name === "chromium" ? { channel: "chromium" } : {});
  for (const [view, options] of Object.entries(VIEWS)) for (const [way, from, stand, press, staff, fills] of WAYS) {
    const context = await browser.newContext({ ...options, ignoreHTTPSErrors: true });
    const page = await context.newPage(); page.setDefaultTimeout(15_000);
    try {
      await page.addInitScript(() => {
        // Every place that a frame was painted at, with the page it showed.
        const seen = []; Object.defineProperty(window, "__seen", { value: seen });
        const look = () => { const at = `${location.pathname} ${Math.round(window.scrollY)}`; if (seen.at(-1) !== at) seen.push(at); requestAnimationFrame(look); };
        requestAnimationFrame(look);
      });
      if (staff) await page.addInitScript((user) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user }); localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1"); }, SEED_USER);
      await page.goto(SITE + from); await page.locator(press).first().waitFor({ state: "attached" }); await sleep(1800);
      if (fills) { await page.locator('input[type="email"]').first().fill("back@example.test"); await page.locator('input[autocomplete="name"]').first().fill("Ada Back"); }
      await page.evaluate((to) => { document.activeElement?.blur?.(); window.scrollTo({ top: to === "foot" ? document.documentElement.scrollHeight : to, behavior: "instant" }); }, stand);
      await sleep(400);
      const left = await y(page), leftPath = new URL(page.url()).pathname;
      await page.evaluate((selector) => { document.querySelector(selector).click(); }, press);
      await page.waitForFunction((path) => location.pathname !== path, leftPath); await sleep(2200);
      const opened = await y(page), openedPath = new URL(page.url()).pathname;
      await page.evaluate(() => { window.scrollTo({ top: 200, behavior: "instant" }); }); await sleep(300); const second = await y(page);
      await page.evaluate(() => { window.__seen?.splice(0); }); await page.goBack({ waitUntil: "commit" }); await sleep(2600);
      const back = await y(page), seen = (await page.evaluate(() => window.__seen ?? [])).filter((at) => at.startsWith(`${leftPath} `)).map((at) => at.split(" ")[1]);
      const kept = fills ? await page.locator('input[type="email"]').first().inputValue() : null;
      await page.goForward({ waitUntil: "commit" }); await sleep(2600); const forward = await y(page);
      const wrong = [opened > 2 ? `opened at ${opened}` : "", Math.abs(back - left) > 2 ? "BACK IS ELSEWHERE" : "", Math.abs(forward - second) > 2 ? "FORWARD IS ELSEWHERE" : "", fills && kept !== "back@example.test" ? "THE WORDS ARE GONE" : ""].filter(Boolean);
      if (wrong.length > 0 && build === "after") off += 1;
      console.log(`${name} ${view} ${build} ${way}: left at ${left}, ${openedPath} opened at ${opened}; Back at ${back} (painted at ${seen.slice(0, 8).join(", ")}); Forward at ${forward} of ${second}${fills ? `; e-mail "${kept}"` : ""}${wrong.length > 0 ? ` <- ${wrong.join(", ")}` : ""}`);
    } catch (error) { if (build === "after") off += 1; console.log(`${name} ${view} ${build} ${way}: ${String(error).replace(/\s+/gu, " ").slice(0, 220)}`); }
    await context.close();
  }
  await browser.close(); await server.stop();
}
console.log(`${name}: ${off === 0 ? "every page of the new build stands where it was left" : `${off} not as wanted`}`);
process.exit(off === 0 ? 0 : 1);
