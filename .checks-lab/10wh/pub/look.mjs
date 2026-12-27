// The front door as its first screen gives way to the page, in one browser: the same picture, to the last pixel? never a frame without it? and what somebody is doing just then, does it still count?
//   node look.mjs --engine=chromium|firefox|webkit --before=http://localhost:5700 --after=http://localhost:5701 --out=<folder> [--only=<part of a name>]
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const engine = args.engine; const out = `${args.out}/${engine}`; mkdirSync(out, { recursive: true });
const browser = await playwright[engine].launch({ headless: true, ...(engine === "chromium" ? { channel: "chromium" } : {}) });
const eyes = await (await (engine === "chromium" ? browser : await playwright.chromium.launch({ headless: true, channel: "chromium" })).newContext()).newPage();
const rows = [];
const say = (name, value) => { rows.push({ name, value }); console.log(`${engine} | ${name} | ${typeof value === "string" ? value : JSON.stringify(value)}`); };
const tell = async (site, what) => (await fetch(`${site}/__${what}`)).text();
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
/** How many pixels differ, and by how much at the most. */
const differ = (a, b) => eyes.evaluate(async ([one, two]) => {
  const read = async (s) => { const p = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const c = new OffscreenCanvas(p.width, p.height).getContext("2d", { willReadFrequently: true }); c.drawImage(p, 0, 0); return c.getImageData(0, 0, p.width, p.height); };
  const [p, q] = [await read(one), await read(two)];
  if (p.width !== q.width || p.height !== q.height) return `another size: ${p.width}x${p.height} and ${q.width}x${q.height}`;
  let any = 0, most = 0, seen = 0, top = 1e9, bottom = -1, left = 1e9, right = -1;
  for (let i = 0; i < p.data.length; i += 4) { const d = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2])); if (d > 0) { any += 1; if (d > 2) { seen += 1; const y = Math.floor(i / 4 / p.width), x = (i / 4) % p.width; top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x); } } most = Math.max(most, d); }
  return any === 0 ? `the same (${p.width}x${p.height})` : `${any} pixels differ, ${seen} by more than 2 steps, most ${most}${seen > 0 ? `, in x ${left}-${right} y ${top}-${bottom}` : ""} (${p.width}x${p.height})`;
}, [a.toString("base64"), b.toString("base64")]);
function watch() {
  const seen = { frames: 0, without: 0, tops: [], stood: false, longest: 0 }; window.__seen = seen; let began = false, last = performance.now();
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility === "visible" && Number(getComputedStyle(e.closest(".rooms__hero") ?? e).opacity) > 0.99; };
  const look = () => {
    const now = performance.now(); if (began) seen.longest = Math.max(seen.longest, Math.round(now - last)); last = now;
    if (document.getElementById("vv-front-door")) seen.stood = true;
    const names = [...document.querySelectorAll("h1.rooms__heroName")].filter(shown), pictures = [...document.querySelectorAll("img.rooms__heroPoster")].filter((i) => shown(i) && i.complete && i.naturalWidth > 0);
    if (names.length > 0 && pictures.length > 0) began = true;
    if (began) { seen.frames += 1; if (names.length !== 1 || pictures.length === 0) seen.without += 1; const top = names[0]?.getBoundingClientRect().top; if (seen.tops.at(-1) !== top) seen.tops.push(top); }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  new MutationObserver(() => { if (document.getElementById("vv-front-door")) seen.stood = true; }).observe(document, { childList: true, subtree: true });
}
/** Letters at 200 %: Chrome's own setting for it. The other two engines cannot be set from here, so there the root is given twice the size. */
const TWICE = "html{font-size:200%}";
const grown = async (context, page, letters) => { if (letters !== true) return; if (engine === "chromium") { const cdp = await context.newCDPSession(page); await cdp.send("Page.enable"); await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } }); } else await page.addInitScript(styled, TWICE); };
const styled = (css) => { addEventListener("DOMContentLoaded", () => { document.head.append(Object.assign(document.createElement("style"), { textContent: css })); }); };
const facts = (page) => page.evaluate(() => `letters ${getComputedStyle(document.documentElement).fontSize}, forced colours ${matchMedia("(forced-colors: active)").matches}, dark ${matchMedia("(prefers-color-scheme: dark)").matches}, less motion ${matchMedia("(prefers-reduced-motion: reduce)").matches}, ${innerWidth}x${innerHeight}`);
const open = async ({ letters, ...options }, extra = {}) => { const context = await browser.newContext({ locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block", ...options, ...extra }); const page = await context.newPage(); page.setDefaultTimeout(20_000); await page.addInitScript(watch); await grown(context, page, letters); return { context, page }; };
const pictureThere = (page, root) => page.waitForFunction((r) => { const i = document.querySelector(`${r} img.rooms__heroPoster`); return i !== null && i.complete && i.naturalWidth > 0; }, root);
const pageThere = async (page) => { await page.waitForFunction(() => document.querySelector("#root .rooms--resolved") !== null && document.querySelector("#vv-front-door") === null); await pictureThere(page, "#root"); };
const settled = async (page) => { await page.evaluate(async () => { await Promise.all([...document.images].filter((i) => i.complete).map((i) => i.decode().catch(() => undefined))); }); await sleep(350); };
const hall = async (page, root) => { await settled(page); const bottom = await page.evaluate((r) => Math.min(innerHeight, document.querySelector(`${r} .rooms__hero`).getBoundingClientRect().bottom), root); const { width } = page.viewportSize(); return page.screenshot({ clip: { x: 0, y: 0, width, height: Math.floor(bottom) }, animations: "disabled" }); };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) };
const desk = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const FIREFOX_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0";
const LOOKS = { phone, desk, "desk, 2x": { ...desk, deviceScaleFactor: 2 }, "phone, reduced motion": { ...phone, reducedMotion: "reduce" }, "desk, dark": { ...desk, colorScheme: "dark" }, "phone, dark": { ...phone, colorScheme: "dark" }, narrow: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2 }, "very narrow": { viewport: { width: 240, height: 500 }, deviceScaleFactor: 2 }, wide: { viewport: { width: 2560, height: 1300 }, deviceScaleFactor: 1 }, "phone on its side": { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 }, "a tablet": { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 }, "larger letters": { ...desk, style: "html{font-size:24px}" }, "desk, reduced motion": { ...desk, reducedMotion: "reduce" }, "desk, letters at 200": { ...desk, letters: true }, "phone, letters at 200": { ...phone, letters: true }, "desk, zoomed to 200": { viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 }, ...(engine === "webkit" ? {} : { "desk, forced colours": { ...desk, forcedColors: "active" }, "phone, forced colours, dark": { ...phone, forcedColors: "active", colorScheme: "dark" } }), ...(engine === "firefox" ? { "as Firefox on Windows": { ...desk, userAgent: FIREFOX_WINDOWS } } : {}) };
const WHOLE = ["phone", "desk", "desk, letters at 200", "phone, letters at 200", "desk, zoomed to 200", "desk, forced colours", "phone, forced colours, dark"];
// The page's own script by its whole name: its style sheet begins with the same letters, and Firefox asks for no picture over HTTP/1.1 while a sheet is on its way.
const PAGE = args.hold ?? "RoomsHomePage-", { before, after } = args;
const wanted = (name) => args.only === undefined || name.includes(args.only);
async function part(name, run) { if (!wanted(name)) return; try { await tell(after, "go"); await tell(before, "go"); await tell(after, "break"); await tell(before, "break"); await run(); } catch (error) { say(`${name} BROKE`, String(error.message).split("\n")[0].slice(0, 300)); } }

for (const [name, { style, ...options }] of Object.entries(LOOKS)) await part(`look: ${name}`, async () => {
  const { context, page } = await open(options); const file = (what) => `${out}/${name.replace(/[^a-z0-9]+/giu, "-")}-${what}.png`;
  if (style !== undefined) await page.addInitScript((css) => { addEventListener("DOMContentLoaded", () => { document.head.append(Object.assign(document.createElement("style"), { textContent: css })); }); }, style);
  // First visit: the page's fonts have not come when it takes over, as on any slow line.
  await tell(after, `hold?${PAGE}&.woff2`); await page.goto(`${after}/`, { waitUntil: "commit" });
  await pictureThere(page, "#vv-front-door"); const standing = await hall(page, "#vv-front-door"); writeFileSync(file("1-standing"), standing);
  await sleep(900); const is = await facts(page); if (WHOLE.includes(name)) await page.screenshot({ path: file("1-standing-whole") });
  await tell(after, `go?${PAGE}`); await pageThere(page); const taken = await hall(page, "#root"); writeFileSync(file("2-page"), taken);
  const seen = await page.evaluate(() => window.__seen);
  await tell(after, "go"); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(700); await settled(page); const whole = await page.screenshot({ animations: "disabled" }); writeFileSync(file("3-with-its-type"), whole);
  // The way back: the browser has the type.
  const again = await context.newPage(); await again.addInitScript(watch); await grown(context, again, options.letters); await tell(after, `hold?${PAGE}`); await again.goto(`${after}/`, { waitUntil: "commit" });
  await pictureThere(again, "#vv-front-door"); await again.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(500);
  const own = await again.evaluate(() => document.getElementById("vv-front-door").classList.contains("has-faces"));
  const second = await hall(again, "#vv-front-door"); await tell(after, "go"); await pageThere(again); await again.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(500); const secondTaken = await hall(again, "#root"); writeFileSync(file("4-again"), second);
  const seenAgain = await again.evaluate(() => window.__seen); await context.close();
  // And the site as it was.
  const old = await open(options); if (style !== undefined) await old.page.addInitScript((css) => { addEventListener("DOMContentLoaded", () => { document.head.append(Object.assign(document.createElement("style"), { textContent: css })); }); }, style);
  await old.page.goto(`${before}/`); await pageThere(old.page); await old.page.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(1200); await settled(old.page); const was = await old.page.screenshot({ animations: "disabled" }); await old.context.close();
  say(`look: ${name}`, { is, "standing and page": await differ(standing, taken), "frames without": `${seen.without} of ${seen.frames}`, "name's places": seen.tops, "again, own type": own, "again, standing and page": await differ(second, secondTaken), "again, frames without": `${seenAgain.without} of ${seenAgain.frames}`, "again, name's places": seenAgain.tops, "the page and the site as it was": await differ(whole, was) });
});

// A release between two visits: every style sheet but the last is the browser's already. The last may be the one with the fonts, so the words must not ask for them ahead of the app.
await part("look: a release between two visits", async () => {
  const { context, page } = await open(phone); await tell(after, "new"); await page.goto(`${after}/`); await pageThere(page); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(700);
  const visit = async () => { const next = await context.newPage(); await tell(after, `hold?${PAGE}`); await next.goto(`${after}/`, { waitUntil: "commit" }); await pictureThere(next, "#vv-front-door"); await sleep(400);
    const got = await next.evaluate(() => ({ "own type": document.getElementById("vv-front-door").classList.contains("has-faces"), sheets: [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => `${l.href.replace(/.*\//u, "").replace(/-[\w-]{8}\.css/u, ".css")} ${performance.getEntriesByName(l.href)[0]?.transferSize === 0 ? "kept" : "new"}, ${[...l.sheet.cssRules].filter((r) => r instanceof CSSFontFaceRule).length} faces of ${l.sheet.cssRules.length} rules`) })); await tell(after, "go"); await pageThere(next); await next.close(); return got; };
  const same = await visit(); await tell(after, "new?yes"); const released = await visit(); await tell(after, "new"); await context.close();
  say("look: a release between two visits", { "nothing new": same, "the last sheet new": released, right: same["own type"] === true && released["own type"] === false });
});

// Every frame, filmed: 25 pictures a second, six goes each. "planted" hides the page for a moment as it takes over: the film has to show it.
for (const [name, options] of [["phone", { viewport: phone.viewport }], ["desk", { viewport: desk.viewport }]]) for (const planted of [false, true]) await part(`film: ${name}${planted ? ", planted" : ""}`, async () => {
  const worst = [];
  for (let go = 0; go < (planted ? 2 : 6); go += 1) {
    const { context, page } = await open(options, { recordVideo: { dir: `${out}/films`, size: options.viewport } });
    if (planted) await page.addInitScript(() => { new MutationObserver((_, me) => { const root = document.querySelector("#root .rooms"); if (root !== null) { me.disconnect(); root.style.visibility = "hidden"; setTimeout(() => { root.style.visibility = ""; }, 90); } }).observe(document, { childList: true, subtree: true }); });
    await tell(after, `hold?${PAGE}&.woff2`); await page.goto(`${after}/`, { waitUntil: "commit" }); await pictureThere(page, "#vv-front-door"); await sleep(700);
    const bottom = await page.evaluate(() => document.querySelector(".rooms__hero").getBoundingClientRect().bottom);
    await tell(after, `go?${PAGE}`); await page.waitForFunction(() => document.querySelector("#root .rooms--resolved") !== null && document.querySelector("#vv-front-door") === null); await sleep(900);
    const film = page.video(); await context.close(); await tell(after, "go");
    const path = await film.path(); const bytes = readFileSync(path).toString("base64");
    worst.push(await eyes.evaluate(async ([data, share]) => {
      const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(160, 160), draw = canvas.getContext("2d", { willReadFrequently: true }), frames = [];
      await new Promise((done, failed) => { video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); }; const next = () => { draw.drawImage(video, 0, 0, video.videoWidth, video.videoHeight * share, 0, 0, 160, 160); frames.push(draw.getImageData(0, 0, 160, 160).data); video.requestVideoFrameCallback(next); }; video.requestVideoFrameCallback(next); void video.play(); });
      const last = frames.at(-1); const apart = frames.map((f) => { let sum = 0; for (let i = 0; i < f.length; i += 4) sum += Math.abs(f[i] - last[i]) + Math.abs(f[i + 1] - last[i + 1]) + Math.abs(f[i + 2] - last[i + 2]); return sum / (160 * 160 * 3); });
      const there = apart.findIndex((d) => d < 2); return { frames: apart.length - there, worst: Math.round(Math.max(...apart.slice(there)) * 100) / 100 };
    }, [bytes, bottom / options.viewport.height]));
  }
  say(`film: ${name}${planted ? ", planted" : ""}`, worst.map((w) => `${w.frames} frames, furthest from the last ${w.worst}`));
});

const formTop = (page) => page.evaluate(() => Math.round(document.querySelector("#enquire").getBoundingClientRect().top));
const still = async (page) => { let last = null; for (let i = 0; i < 40; i += 1) { const now = await page.evaluate(() => scrollY); if (now === last) return now; last = now; await sleep(250); } return last; };
await part("pressed: a finger is down on Log in as the page comes", async () => {
  const { context, page } = await open(desk); await tell(after, `hold?${PAGE}`); await page.goto(`${after}/`, { waitUntil: "commit" });
  const box = await page.locator("#vv-front-door .rooms__navLogin").boundingBox(); await page.mouse.move(box.x + 20, box.y + 15); await page.mouse.down(); await tell(after, "go"); await sleep(1200);
  const meanwhile = await page.evaluate(() => ({ standing: document.querySelector("#vv-front-door") !== null, page: document.querySelector("#root .rooms") !== null })); await page.mouse.up(); await page.waitForURL("**/login"); say("pressed: a finger is down on Log in as the page comes", { meanwhile, then: new URL(page.url()).pathname }); await context.close();
});
await part("pressed: let go beside it", async () => {
  const { context, page } = await open(desk); await tell(after, `hold?${PAGE}`); await page.goto(`${after}/`, { waitUntil: "commit" });
  const box = await page.locator("#vv-front-door .rooms__navLogin").boundingBox(); await page.mouse.move(box.x + 20, box.y + 15); await page.mouse.down(); await tell(after, "go"); await sleep(600); await page.mouse.move(400, 500); await page.mouse.up(); const at = Date.now(); await pageThere(page); say("pressed: let go beside it", { "page after ms": Date.now() - at, at: new URL(page.url()).pathname }); await context.close();
});
for (const name of ["Ask about a date", "Log in", "Take the panorama tour"]) await part(`keyboard: ${name}`, async () => {
  const { context, page } = await open(desk); await tell(after, `hold?${PAGE}`); await page.goto(`${after}/`, { waitUntil: "commit" });
  await page.locator("#vv-front-door").getByRole("link", { name }).focus(); await tell(after, "go"); await pageThere(page);
  say(`keyboard: ${name}`, await page.evaluate(() => ({ stands: document.activeElement?.textContent, inPage: document.querySelector("#root")?.contains(document.activeElement) }))); await context.close();
});
await part("scrolled: a small window", async () => {
  const { context, page } = await open({ viewport: { width: 320, height: 380 } }); await tell(after, `hold?${PAGE}&.woff2`); await page.goto(`${after}/`, { waitUntil: "commit" }); await pictureThere(page, "#vv-front-door");
  const y = await page.evaluate(async () => { document.documentElement.style.scrollBehavior = "auto"; scrollTo(0, 1e6); await new Promise(requestAnimationFrame); return { y: scrollY, name: document.querySelector("h1").getBoundingClientRect().top }; });
  await tell(after, `go?${PAGE}`); await pageThere(page); await sleep(500); say("scrolled: a small window", { before: y, after: await page.evaluate(() => ({ y: scrollY, name: document.querySelector("h1").getBoundingClientRect().top })) }); await tell(after, "go"); await context.close();
});
for (const [name, options] of [["phone", phone], ["desk", desk]]) await part(`the form: ${name}`, async () => {
  const tops = {};
  for (const [what, site] of [["was", before], ["is", after]]) {
    for (const address of ["/#enquire", "/?room=saloon#enquire"]) { const { context, page } = await open(options); await page.goto(`${site}${address}`); await pageThere(page); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(800); await still(page); tops[`${what} ${address}`] = await formTop(page); await context.close(); }
    const { context, page } = await open(options); if (what === "is") await tell(after, `hold?${PAGE}`); await page.goto(`${site}/`, { waitUntil: "commit" }); if (what === "was") await pageThere(page);
    await page.locator(".rooms__primaryNav").getByRole("link", { name: "Ask about a date" }).click(); await sleep(500); if (what === "is") { await page.screenshot({ path: `${out}/${name}-asked-for-the-form.png` }); await tell(after, "go"); await pageThere(page); }
    await sleep(1500); await still(page); tops[`${what} pressed`] = await formTop(page); tops[`${what} address`] = await page.evaluate(() => location.hash); await context.close();
  }
  say(`the form: ${name} (its top in the window)`, tops);
});
await part("back and forward", async () => {
  const { context, page } = await open(desk); await tell(after, `hold?${PAGE}`); await page.goto(`${after}/`, { waitUntil: "commit" }); await page.locator("#vv-front-door").getByRole("link", { name: "Log in" }).click(); await page.waitForURL("**/login"); await tell(after, "go"); await sleep(800);
  await page.goBack(); await pageThere(page); const first = new URL(page.url()).pathname; await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; scrollTo(0, 700); }); await sleep(400);
  await page.locator("#root").getByRole("link", { name: /privacy/iu }).first().evaluate((l) => { l.click(); }); await page.waitForURL("**/privacy"); await sleep(600); const away = await page.evaluate(() => document.querySelector("#vv-front-door, template") !== null); await page.goBack(); await page.waitForURL(`${after}/`); await sleep(900);
  const back = await page.evaluate(() => ({ y: scrollY, standing: document.querySelector("#vv-front-door") !== null, page: document.querySelector("#root .rooms--resolved") !== null })); await page.goForward(); await page.waitForURL("**/privacy"); say("back and forward", { first, "anything of it on the next page": away, back, forward: new URL(page.url()).pathname }); await context.close();
});
await part("other addresses", async () => {
  for (const address of ["/login", "/fresh", "/privacy", "/pricing", "/plan?space=grand-hall", "/tour", "/room/grand-hall", "/dashboard", "/proposal-share/none", "/nowhere", "/index.html"]) {
    const got = {};
    for (const [what, site] of [["was", before], ["is", after]]) {
      const { context, page } = await open(desk); await tell(site, "asked"); await page.goto(`${site}${address}`, { waitUntil: "domcontentloaded" }).catch(() => undefined); await sleep(1500);
      got[what] = { stood: await page.evaluate(() => window.__seen.stood || document.querySelector("template") !== null), pictures: [...new Set(JSON.parse(await tell(site, "asked")).filter((p) => /\/images\//u.test(p)))].sort().join(" "), title: await page.title() }; await context.close();
    }
    say(`address ${address}`, got.is.stood ? "IT STOOD THERE" : got.was.pictures === got.is.pictures && got.was.title === got.is.title ? `as it was (${got.is.title})` : got);
  }
});
await part("without JavaScript", async () => {
  for (const address of ["/", "/fresh", "/nowhere"]) { const texts = []; for (const site of [before, after]) { const { context, page } = await open(desk, { javaScriptEnabled: false }); await page.goto(`${site}${address}`); texts.push((await page.locator("body").innerText()).trim()); await context.close(); } say(`without JavaScript ${address}`, { was: texts[0].slice(0, 120), "is the same": texts[0] === texts[1] }); }
});
await part("staff signed in", async () => {
  const shots = []; for (const site of [before, after]) { const { context, page } = await open(desk); await page.addInitScript(() => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "7a000000-0000-4000-8000-000000000011", email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: "7a000000-0000-4000-8000-000000000001" } }); }); await page.goto(`${site}/`); await pageThere(page); await page.evaluate(() => document.fonts.ready.then(() => undefined)); await sleep(1000); await settled(page); shots.push([await page.screenshot({ animations: "disabled" }), new URL(page.url()).pathname, await page.locator(".rooms__primaryNav").innerText()]); await context.close(); }
  say("staff signed in", { "they are at": [shots[0][1], shots[1][1]], menu: shots[1][2].replace(/\s+/gu, " "), picture: await differ(shots[0][0], shots[1][0]) });
});
for (const [name, options] of [["phone", phone], ["desk", desk]]) await part(`when it fails: ${name}`, async () => {
  const words = async (page) => page.evaluate(() => ({ name: document.querySelector("h1.rooms__heroName")?.getBoundingClientRect().height > 0, alert: [...document.querySelectorAll('[role="alert"]')].map((a) => { const r = a.getBoundingClientRect(); return `${a.innerText.replace(/\s+/gu, " ")} (in the window: ${r.top < innerHeight && r.bottom <= innerHeight + 1 && r.bottom > 0})`; }) }));
  const { context, page } = await open(options); const main = /src="(\/assets\/index-[^"]+\.js)"/u.exec(await (await fetch(`${after}/`)).text())[1];
  await tell(after, `break?${main}`); await page.goto(`${after}/`, { waitUntil: "commit" }); await page.locator('[role="alert"]').first().waitFor({ timeout: 25_000 }); await sleep(500); say(`when it fails: ${name}, the app's own file`, await words(page)); await page.screenshot({ path: `${out}/${name}-failed-app.png` });
  await tell(after, "break"); await page.getByRole("button", { name: "Try again" }).click(); await pageThere(page); say(`when it fails: ${name}, Try again`, "the page came"); await context.close();
  const two = await open(options); await tell(after, `break?${PAGE}`); await two.page.goto(`${after}/`, { waitUntil: "commit" }); await two.page.locator('[role="alert"]').first().waitFor({ timeout: 40_000 }).catch(() => undefined); await sleep(500); say(`when it fails: ${name}, the page's file`, await words(two.page)); await two.page.screenshot({ path: `${out}/${name}-failed-page.png` }); await two.context.close(); await tell(after, "break");
  const three = await open(options); await tell(after, `hold?${main}`); await three.page.goto(`${after}/`, { waitUntil: "commit" }); await three.page.locator('[role="alert"]').first().waitFor({ timeout: 35_000 }); await sleep(300); say(`when it fails: ${name}, the app's file never comes`, await words(three.page)); await three.page.screenshot({ path: `${out}/${name}-slow-app.png` }); await three.context.close(); await tell(after, "go");
});
// Not where the words are but when somebody can read them: the first frame in which every box around them is opaque. The page opens itself once more before it says so; this is the second opening.
await part("when it fails: how soon the words show", async () => {
  const main = {}; for (const site of [before, after]) main[site] = /src="(\/assets\/index-[^"]+\.js)"/u.exec(await (await fetch(`${site}/`)).text())[1];
  const got = { before: [], after: [] };
  for (let n = 0; n < 4; n += 1) for (const what of n % 2 === 0 ? ["before", "after"] : ["after", "before"]) {
    const site = what === "before" ? before : after; const { context, page } = await open(phone);
    await page.addInitScript(() => { const look = () => { const a = document.querySelector('[role="alert"]'); if (a !== null) { const w = window.__words ??= { there: Math.round(performance.now()) }; let o = 1; for (let e = a; e instanceof Element; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); const r = a.getBoundingClientRect();
      if (o > 0.95 && getComputedStyle(a).visibility === "visible" && r.top < innerHeight && r.bottom > 0) { w.shown = Math.round(performance.now()); return; } } requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await tell(site, `break?${main[site]}`); await page.goto(`${site}/`, { waitUntil: "commit" }).catch(() => undefined); await page.waitForFunction(() => window.__words?.shown > 0, null, { timeout: 25_000 }); const w = await page.evaluate(() => window.__words); got[what].push(`there ${w.there}, shown ${w.shown}: ${w.shown - w.there} ms later`); await context.close(); await tell(site, "break");
  }
  say("when it fails: how soon the words show", got);
});
// A mouse that rests on a way in as the page comes: does it light up anew?
await part("a mouse rests on a way in", async () => {
  const { context, page } = await open(desk); await tell(after, `hold?${PAGE}`); await page.goto(`${after}/`, { waitUntil: "commit" }); await pictureThere(page, "#vv-front-door");
  const box = await page.locator("#vv-front-door").getByRole("link", { name: "Take the panorama tour" }).boundingBox(); await page.mouse.move(box.x + 30, box.y + 15); await sleep(500);
  await page.evaluate(() => { const seen = window.__lit = []; const look = () => { const link = [...document.querySelectorAll("a.rooms__enter")].at(-1); const now = getComputedStyle(link).backgroundColor; if (seen.at(-1)?.[1] !== now) seen.push([Math.round(performance.now()), now, link.closest("#root") === null ? "standing" : "page"]); requestAnimationFrame(look); }; requestAnimationFrame(look); });
  await sleep(100); await tell(after, "go"); await pageThere(page); await sleep(600); const lit = await page.evaluate(() => window.__lit); say("a mouse rests on a way in", { "colours of the button": lit.length, first: lit[0], last: lit.at(-1), "from the first change to the last, ms": lit.length > 1 ? lit.at(-1)[0] - lit[1][0] : 0 }); await context.close();
});
writeFileSync(`${out}/rows.json`, JSON.stringify(rows, null, 1));
await browser.close(); process.exit(0);
