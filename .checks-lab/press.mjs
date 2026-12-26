// Why do a page's timers and its code wait while a finger is down? The built site, pressed where nothing is, with one kind of listener after another left out.
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { SITE, startServer } from "./server.mjs";
const out = process.argv[3]; mkdirSync(out, { recursive: true });
const server = await startServer({ dist: process.argv[2], publicDir: process.argv[4] }); server.setNet({ rtt: 20, apiMs: 60, plantMs: 0, refuse: null });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" };
async function open(path, { without = [], prepare } = {}) {
  const context = await browser.newContext(phone); const page = await context.newPage(); const own = await context.newCDPSession(page);
  await page.addInitScript((kinds) => {
    const add = EventTarget.prototype.addEventListener; window.realAdd = add; window.kinds = {};
    EventTarget.prototype.addEventListener = function (type, ...rest) {
      const on = this === window ? "window" : this === document ? "document" : this instanceof Element ? `${this.tagName.toLowerCase()}#${this.id}` : this.constructor.name;
      if (/touch|pointer|mouse|wheel|gesture|click/u.test(type)) { const o = rest[1]; window.kinds[`${on} ${type} ${o !== null && typeof o === "object" ? `passive:${String(o.passive)}` : "plain"}`] = (window.kinds[`${on} ${type} ${o !== null && typeof o === "object" ? `passive:${String(o.passive)}` : "plain"}`] ?? 0) + 1; }
      if (kinds.some((k) => type.startsWith(k))) return;
      return add.call(this, type, ...rest);
    };
  }, without);
  if (prepare !== undefined) await prepare(page);
  await page.goto(SITE + path, { waitUntil: "load", timeout: 40_000 }); await page.waitForTimeout(3_000); await own.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  return { context, page, own };
}
async function press({ page, own }, held = 150) {
  await page.evaluate(() => { window.said = {}; let t = 0; const at = (k) => () => { window.said[k] ??= Math.round(performance.now() - t); performance.mark(`probe ${k}`); }; const add = window.realAdd ?? EventTarget.prototype.addEventListener;
    add.call(window, "pointerdown", (event) => { t = event.timeStamp; at("heard")(); setTimeout(at("timer"), 0); }, { passive: true, capture: true, once: true }); add.call(window, "pointerup", at("up"), { passive: true, capture: true, once: true }); });
  const spot = await page.evaluate(() => { const h = document.querySelector("h1"); if (h === null) return [195, 300]; h.scrollIntoView({ block: "center" }); const b = h.getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; });
  await page.waitForTimeout(500); const [x, y] = spot;
  await own.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await page.waitForTimeout(held); await own.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(500);
  return page.evaluate(() => window.said);
}
const tell = (name, all) => { console.log(`LAB ${name.padEnd(58)} timer after ${all.map((s) => `${String(s.timer)} (heard ${String(s.heard)}, up ${String(s.up)})`).join(" | ")}`); };
const three = async (name, path, how) => { const it = await open(path, how); tell(name, [await press(it), await press(it), await press(it)]); return it; };
for (const path of ["/", "/fresh", "/login"]) { const it = await three(`${path} as it is`, path); if (path === "/") console.log(`LAB   listeners: ${JSON.stringify(await it.page.evaluate(() => window.kinds))}`); await it.context.close(); }
for (const kinds of [["touchend", "touchcancel"], ["touchstart", "touchmove"], ["touch"], ["pointer"], ["mouse"], ["wheel"], ["gesture"], ["touch", "pointer"], ["touch", "pointer", "mouse", "wheel", "gesture", "click"]]) { const it = await three(`/ without ${kinds.join(", ")}`, "/", { without: kinds }); await it.context.close(); }
{ const it = await three("/ with none of our code", "/", { prepare: (page) => page.route(/\/assets\/.*\.js/u, (route) => route.abort()) }); await it.context.close(); }
{ const it = await three("/ with neither code nor styles", "/", { prepare: (page) => page.route(/\/assets\/.*\.(?:js|css)/u, (route) => route.abort()) }); await it.context.close(); }
const html = (body, head = "") => (page) => page.route((url) => url.pathname === "/", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>${head}</head><body>${body}</body></html>` }));
{ const it = await three("a page of two lines", "/", { prepare: html("<h1>one</h1>", '<meta name="viewport" content="width=device-width">') }); await it.context.close(); }
{ const it = await three("two lines, with our viewport", "/", { prepare: html("<h1>one</h1>", (/<meta name="viewport"[^>]*>/u.exec(readFileSync(`${process.argv[2]}/index.html`, "utf8")) ?? [""])[0]) }); await it.context.close(); }
{ const it = await three("two lines, longer than the screen", "/", { prepare: html('<h1>one</h1><div style="height:3000px"></div>', '<meta name="viewport" content="width=device-width">') }); await it.context.close(); }
{ const it = await three("two lines and a picture that is coming", "/", { prepare: html('<h1>one</h1><img src="/images/venue/ladder/grand-hall-room-1535.webp">', '<meta name="viewport" content="width=device-width">') }); await it.context.close(); }
// The browser's own words.
for (const [name, path, how] of [["front", "/", {}], ["two-lines", "/", { prepare: html("<h1>one</h1>", '<meta name="viewport" content="width=device-width">') }], ["long", "/", { prepare: html('<h1>one</h1><div style="height:3000px"></div>', '<meta name="viewport" content="width=device-width">') }]]) {
  const it = await open(path, how); await press(it);
  await browser.startTracing(it.page, { path: `${out}/${name}.json`, categories: ["blink.user_timing", "input", "disabled-by-default-renderer.scheduler", "disabled-by-default-renderer.scheduler.debug", "renderer.scheduler", "devtools.timeline"] });
  tell(`recorded: ${name}`, [await press(it)]); await browser.stopTracing(); await it.context.close();
}
await browser.close(); await server.close?.(); process.exit(0);
