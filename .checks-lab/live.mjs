// The live site as somebody who is not signed in meets it. It only reads: no request that writes ever leaves the browser.
//   node live.mjs look <out>     the public pages in three browsers, and a first file that does not come
//   node live.mjs moves <out>    from a press to the next page's own heading, five times each
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium, firefox, webkit } = createRequire(join(process.cwd(), "package.json"))("@playwright/test");

const SITE = "https://venviewer.com";
const [what, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const SIZES = { desk: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true } };
let bad = 0;
const say = (text) => console.log(text);
const wrong = (text) => { bad += 1; console.log(`WRONG ${text}`); };

/** What writes is refused in the page itself, so that the browser's own cache works as it does for a visitor. */
function readOnly() {
  const refused = []; Object.defineProperty(window, "__refused", { value: refused });
  const reads = (method) => ["GET", "HEAD", "OPTIONS"].includes(String(method ?? "GET").toUpperCase());
  const { fetch } = window;
  window.fetch = function (input, init) {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (reads(method)) return fetch.apply(this, arguments);
    refused.push(`${method} ${new URL(input instanceof Request ? input.url : String(input), location.href).pathname}`);
    return Promise.reject(new TypeError("Failed to fetch"));
  };
  const { open, send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, address) { this.__writes = !reads(method); if (this.__writes) refused.push(`${method} ${address}`); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__writes) { this.dispatchEvent(new Event("error")); return undefined; } return send.apply(this, arguments); };
  navigator.sendBeacon = (address) => { refused.push(`beacon ${String(address)}`); return true; };
}
async function visitor(browser, size) {
  const context = await browser.newContext({ ...SIZES[size], locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });
  await context.addInitScript(readOnly);
  return context;
}
/** The app runs: its opening screen is gone and a heading of its own stands on the page. */
const opened = (page, limit = 30_000) => page.waitForFunction(() => !document.getElementById("vv-bootstrap") && [...document.querySelectorAll("h1")].some((h) => h.getClientRects().length > 0 && h.textContent.trim() !== ""), null, { timeout: limit });
const heading = (page) => page.evaluate(() => [...document.querySelectorAll("h1")].find((h) => h.getClientRects().length > 0)?.textContent.trim().replaceAll(/\s+/gu, " ") ?? "");

const PAGES = ["/", "/fresh", "/pricing", "/trades-house", "/trades-hall-leaflet", "/venues/trades-hall/rooms/grand-hall", "/venues/trades-hall/rooms/saloon", "/privacy", "/terms", "/accessibility", "/login", "/sheet-check", "/no-such-page"];

async function look() {
  for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await type.launch();
    for (const size of name === "chromium" ? ["desk", "phone"] : ["desk"]) {
      const context = await visitor(browser, size);
      for (const path of name === "chromium" ? PAGES : ["/", "/pricing", "/login"]) {
        const page = await context.newPage(); const errors = [], failed = [];
        page.on("pageerror", (error) => errors.push(error.message.slice(0, 160)));
        page.on("response", (answer) => { if (answer.status() >= 400) failed.push(`${answer.status()} ${new URL(answer.url()).host}${new URL(answer.url()).pathname}`); });
        const started = Date.now(); let took = "";
        try {
          const answer = await page.goto(SITE + path, { waitUntil: "commit", timeout: 30_000 });
          await opened(page); took = `${Date.now() - started} ms`;
          await page.waitForTimeout(1_500);
          const found = await page.evaluate(() => ({
            wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            broken: [...document.images].filter((image) => image.complete && image.naturalWidth === 0 && image.currentSrc !== "").map((image) => image.currentSrc.slice(-70)),
            lost: document.querySelector("[data-testid^='error-boundary-']") !== null, refused: window.__refused,
          }));
          say(`${name} ${size} ${path}: ${answer?.status() ?? 0}, "${(await heading(page)).slice(0, 70)}" after ${took}${found.refused.length > 0 ? `, kept back: ${[...new Set(found.refused)].join(", ").slice(0, 160)}` : ""}`);
          if (found.wide > 1) wrong(`${name} ${size} ${path} is ${found.wide} px wider than the screen`);
          if (found.broken.length > 0) wrong(`${name} ${size} ${path} has pictures that did not come: ${found.broken.join(", ")}`);
          if (found.lost) wrong(`${name} ${size} ${path} shows the recovery screen`);
          if (errors.length > 0) wrong(`${name} ${size} ${path} threw: ${[...new Set(errors)].join(" | ")}`);
          if (failed.length > 0) say(`  answers that were refused: ${[...new Set(failed)].slice(0, 6).join(", ")}`);
        } catch (error) { wrong(`${name} ${size} ${path} did not open: ${String(error).slice(0, 160)}`); }
        await page.screenshot({ path: join(out, `${name}-${size}${path.replaceAll("/", "_")}.png`) }).catch(() => undefined);
        await page.close();
      }
      await context.close();
    }
    // The first file of the site fails: once, always, and never answering at all.
    for (const how of ["once", "always", "never answers"]) {
      const context = await visitor(browser, "phone"); const page = await context.newPage(); let asked = 0, helped = false; const started = Date.now();
      await page.route(/\/assets\/index-[\w-]+\.js$/u, async (route) => {
        asked += 1;
        if (helped || (how === "once" && asked > 1)) { await route.continue(); return; }
        if (how === "never answers") return; // held until the page goes
        await route.abort("connectionreset");
      });
      try {
        await page.goto(`${SITE}/pricing`, { waitUntil: "commit" });
        if (how !== "once") {
          await page.getByRole("button", { name: "Try again" }).waitFor({ timeout: 60_000 });
          const words = await page.locator("[role=alert]").innerText(); say(`${name}, the first file ${how}: after ${Date.now() - started} ms it says "${words.replaceAll(/\s+/gu, " ")}"`);
          await page.screenshot({ path: join(out, `${name}-first-file-${how.replaceAll(" ", "-")}.png`) });
          helped = true; await page.getByRole("button", { name: "Try again" }).click();
        }
        await opened(page); say(`${name}, the first file fails ${how}: open after ${Date.now() - started} ms, asked for ${asked} times, "${await heading(page)}"`);
      } catch (error) { wrong(`${name}, the first file ${how}: ${String(error).slice(0, 200)}`); await page.screenshot({ path: join(out, `${name}-first-file-${how.replaceAll(" ", "-")}-wrong.png`) }).catch(() => undefined); }
      await context.close();
    }
    await browser.close();
  }
}

const MOVES = [
  ["/", "Pricing", "/pricing"], ["/", "Log in", "/login"], ["/", "Ask about a date", "/#enquire"], ["/pricing", "home", "/"], ["/privacy", "terms", "/terms"],
];
async function moves() {
  const browser = await chromium.launch(); const rows = [];
  for (const size of ["desk", "phone"]) for (const [from, link, to] of MOVES) {
    const first = [], again = [];
    for (let run = 0; run < 5; run += 1) {
      const context = await visitor(browser, size); const page = await context.newPage();
      if (size === "phone") {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 60, downloadThroughput: 9e6 / 8, uploadThroughput: 3e6 / 8 });
      }
      for (const list of [first, again]) {
        await page.goto(SITE + from, { waitUntil: "load" }); await opened(page); await page.waitForTimeout(3_000);
        const target = page.locator(`a[href="${to}"]`).filter({ visible: true }).first();
        if (await target.count() === 0) break;
        await target.scrollIntoViewIfNeeded(); const before = await heading(page);
        const place = await target.evaluate((link) => { const box = link.getClientRects()[0]; return { x: box.x, y: box.y, width: box.width, height: box.height }; });
        await page.mouse.move(place.x + place.width / 2, place.y + place.height / 2); await page.waitForTimeout(80);
        const started = Date.now(); await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
        if (to.includes("#")) await page.waitForFunction(() => { const form = document.querySelector("#enquire"); return form !== null && form.getBoundingClientRect().top < innerHeight / 2; }, null, { timeout: 20_000 });
        else await page.waitForFunction(([path, old]) => location.pathname === path && !document.getElementById("vv-bootstrap") && [...document.querySelectorAll("h1")].some((h) => h.getClientRects().length > 0 && h.textContent.trim() !== "" && h.textContent.trim().replaceAll(/\s+/gu, " ") !== old), [to, before], { timeout: 20_000 }).catch(() => undefined);
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); })); list.push(Date.now() - started);
      }
      await context.close();
    }
    const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? "none";
    rows.push({ size, from, to, link, first, again }); say(`${size} ${from} to ${to}: ${middle(first)} ms the first time (${first.join(", ")}), ${middle(again)} again (${again.join(", ")})`);
  }
  writeFileSync(join(out, "moves.json"), JSON.stringify(rows, null, 2)); await browser.close();
}
await (what === "look" ? look() : moves());
say(bad === 0 ? "nothing wrong" : `${bad} things wrong`); process.exit(bad === 0 ? 0 : 1);
