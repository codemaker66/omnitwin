// The hall team's room drawings, before and after, in turns: how long until the drawing is on the screen (decoded and painted), and what the page
// says when something goes wrong. Reads its sites from the two servers that the job starts; nothing leaves this machine.
//   node plans.mjs <part> --before=<port> --after=<port> --plan=<plan id> [--until=<seconds from now>]
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http2 from "node:http2";
import { join } from "node:path";
import { HOME, RESULTS, TREE } from "./bench/home.mjs";
const [part, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const SITES = { before: Number(args.before), after: Number(args.after) };
const stop = performance.now() + Number(args.until ?? 900) * 1000;
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" };
const DEVICES = { office: { page: { viewport: { width: 1440, height: 900 } }, cpu: 1, mbps: 50, rtt: 20 }, large: { page: { viewport: { width: 2560, height: 1440 } }, cpu: 1, mbps: 50, rtt: 20 },
  phone: { page: PHONE, cpu: 4, mbps: 9, rtt: 60 }, oldphone: { page: PHONE, cpu: 6, mbps: 1.6, rtt: 150 }, faint: { page: PHONE, cpu: 6, mbps: 0.2, rtt: 600 } };
const WHO = { id: "7a000000-0000-4000-8000-000000000011", email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: "7a000000-0000-4000-8000-000000000001" };
const spki = () => readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8");
const rest_ = (ms) => new Promise((done) => { setTimeout(done, ms); });
const net = async (port, query) => { await fetch(`http://127.0.0.1:${String(port + 2)}/net?${query}`); };
mkdirSync(`${HOME}/scratch`, { recursive: true });

function inPage(who) {
  Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
  Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
  Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: who });
  window.__pressed = 0; window.__painted = [];
  document.addEventListener("click", (e) => { window.__pressed = e.timeStamp; }, true);
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__painted.push({ at: e.renderTime, url: e.url }); }).observe({ type: "element", buffered: true }); } catch { /* not in this browser */ }
  const IMAGE = "img.hk-room-reference-image, img.hk-room-reference-cropped-image";
  new MutationObserver(() => { for (const img of document.querySelectorAll(IMAGE)) if (!img.hasAttribute("elementtiming")) img.setAttribute("elementtiming", "plan"); }).observe(document, { subtree: true, childList: true });
  // The first moment at which the drawing of that room is loaded, decoded and in a painted frame, or at which the page says that it could not load.
  window.__drawing = (room, limit) => new Promise((done) => {
    const from = performance.now();
    const look = async () => {
      const img = document.querySelector(IMAGE);
      const loading = document.querySelector(".hk-room-reference-loading");
      const failed = document.querySelector(".hk-room-reference-error");
      if (failed !== null) { done({ says: failed.textContent, at: performance.now(), pressed: window.__pressed }); return; }
      if (img !== null && img.alt.startsWith(room) && img.complete && img.naturalWidth > 0 && loading === null) {
        await img.decode().catch(() => undefined);
        requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => { done({ at: performance.now(), pressed: window.__pressed, src: img.currentSrc.replace(location.origin, ""), wide: img.naturalWidth, high: img.naturalHeight }); }; c.port2.postMessage(null); });
        return;
      }
      if (performance.now() - from > limit) { done({ waiting: loading?.textContent ?? "nothing said", at: performance.now(), pressed: window.__pressed }); return; }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
async function person(device) {
  const profile = mkdtempSync(join(`${HOME}/scratch`, "p-"));
  const context = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, ...DEVICES[device].page, timezoneId: "Europe/London", locale: "en-GB", serviceWorkers: "block",
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki()}`, "--disable-background-networking"] });
  return { context, done: async () => { await context.close(); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } };
}
const line = (d, offline = false) => ({ offline, latency: 0, downloadThroughput: d.mbps * 125_000, uploadThroughput: d.mbps * 125_000 / 3 });
async function tab(context, device, { slow = true } = {}) {
  const page = await context.newPage(); const cdp = await context.newCDPSession(page); const files = new Map();
  cdp.on("Network.requestWillBeSent", (e) => { files.set(e.requestId, { url: e.request.url }); });
  cdp.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (f) { f.kept = e.response.fromDiskCache === true; f.status = e.response.status; } });
  cdp.on("Network.requestServedFromCache", (e) => { const f = files.get(e.requestId); if (f) f.kept = true; });
  cdp.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) f.bytes = e.encodedDataLength; });
  cdp.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) f.failed = e.errorText; });
  await cdp.send("Network.enable");
  if (slow) { await cdp.send("Network.emulateNetworkConditions", line(DEVICES[device])); await cdp.send("Emulation.setCPUThrottlingRate", { rate: DEVICES[device].cpu }); }
  await page.addInitScript(inPage, WHO);
  return { page, cdp, files };
}
const drawing = (page, room, limit = 90_000) => page.evaluate(([r, l]) => window.__drawing(r, l), [room, limit]);
const plansOf = (files) => [...files.values()].filter((f) => f.url.includes("/room-plans/")).map((f) => `${f.url.replace(/^.*room-plans\//u, "")} ${f.kept ? "kept" : f.failed ?? `${String(f.status)} ${String(f.bytes)}`}`);
const weight = (files) => [...files.values()].filter((f) => f.kept !== true).reduce((a, f) => a + (f.bytes ?? 0), 0);
const press = async (page, device, locator) => { if (DEVICES[device].page.hasTouch) await locator.tap(); else await locator.click(); };
const roomButton = (page, name) => page.getByLabel("Choose a room").getByRole("button", { name });
const address = (port, path) => `https://site.localhost:${String(port)}${path}`;

const rows = [];
const add = (row) => { rows.push(row); writeFileSync(`${RESULTS}/plans-${part}.json`, JSON.stringify(rows, null, 1)); };
const middle = (l) => { const s = [...l].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const TURNS = ["before", "after", "after", "before"];

async function roomsGo(which, device, turn) {
  const who = await person(device); const port = SITES[which];
  try {
    const visit = async (what, path, room) => {
      const t = await tab(who.context, device); await t.page.goto(address(port, path), { waitUntil: "commit", timeout: 90_000 });
      const seen = await drawing(t.page, room); await rest_(300);
      add({ which, device, turn, what, ms: seen.src === undefined ? null : Math.round(seen.at), src: seen.src, plan: plansOf(t.files), all: weight(t.files), timing: await t.page.evaluate(() => window.__painted.map((p) => [Math.round(p.at), p.url.slice(-30)])), says: seen.says ?? seen.waiting });
      return t;
    };
    const one = await visit("page, first visit", "/hallkeeper/rooms", "Grand Hall");
    await rest_(700);
    for (const [what, room] of [["press Saloon", "Saloon"], ["press Grand Hall again", "Grand Hall"]]) {
      one.files.clear(); await press(one.page, device, roomButton(one.page, room)); const seen = await drawing(one.page, room);
      await rest_(200); add({ which, device, turn, what, ms: seen.src === undefined ? null : Math.round(seen.at - seen.pressed), src: seen.src, plan: plansOf(one.files), says: seen.says ?? seen.waiting });
    }
    await one.page.close(); await rest_(400);
    const two = await visit("page, second visit", "/hallkeeper/rooms", "Grand Hall"); await two.page.close();
    const three = await visit("page, app kept, a room not seen yet", "/hallkeeper/rooms?room=robert-adam-room", "Robert Adam Room"); await three.page.close();
  } catch (e) { add({ which, device, turn, what: "went wrong", says: String(e.message).slice(0, 300) }); } finally { await who.done(); }
}
async function openSheet(page, port) {
  await page.goto(address(port, `/hallkeeper/${args.plan}`), { waitUntil: "commit", timeout: 90_000 });
  const plan = page.getByRole("group", { name: "Show on this phone" }).getByRole("button", { name: "Plan" });
  await page.locator(".hkf-stages").waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  if (await plan.isVisible()) await plan.click();
  return page.locator(".hkf-segment").getByRole("button", { name: "Room plan" });
}
async function sheetGo(which, device, turn) {
  const who = await person(device);
  try {
    const t = await tab(who.context, device); const button = await openSheet(t.page, SITES[which]); t.files.clear();
    await press(t.page, device, button); const seen = await drawing(t.page, "Grand Hall"); await rest_(200);
    add({ which, device, turn, what: "sheet: press Room plan", ms: seen.src === undefined ? null : Math.round(seen.at - seen.pressed), src: seen.src, plan: plansOf(t.files), says: seen.says ?? seen.waiting });
  } catch (e) { add({ which, device, turn, what: "went wrong", says: `sheet: ${String(e.message).slice(0, 300)}` }); } finally { await who.done(); }
}
function table() {
  const keys = [...new Set(rows.map((r) => `${r.device} | ${r.what}`))];
  for (const key of keys) {
    const [device, what] = key.split(" | "); const of = (w) => rows.filter((r) => r.which === w && r.device === device && r.what === what);
    const say = (l) => { const ms = l.map((r) => r.ms).filter((m) => typeof m === "number"); return ms.length === 0 ? `none (${l[0]?.says ?? "-"})` : `${String(middle(ms))} ms (${String(Math.min(...ms))}-${String(Math.max(...ms))}, ${String(ms.length)} goes)`; };
    const b = of("before"), a = of("after"); const m = (l) => middle(l.map((r) => r.ms).filter((x) => typeof x === "number"));
    console.log(`${key}: before ${say(b)}, after ${say(a)}, ${(m(b) / m(a)).toFixed(1)} times | ${b[0]?.plan?.join(", ")} -> ${a[0]?.plan?.join(", ")}${b[0]?.all === undefined ? "" : ` | whole page ${String(Math.round(b[0].all / 1024))} -> ${String(Math.round((a[0]?.all ?? 0) / 1024))} kB`}`);
  }
}

if (part === "speed") {
  for (const [device, goes, sheets] of [["phone", 5, 4], ["oldphone", 5, 3], ["office", 4, 3]]) {
    for (const p of Object.values(SITES)) await net(p, `rtt=${String(DEVICES[device].rtt)}`);
    for (let k = 0; k < goes * 2; k += 1) { if (performance.now() > stop) { console.log(`no time left: ${device} rooms, go ${String(k)}`); break; } await roomsGo(TURNS[k % 4], device, k); }
    for (let k = 0; k < sheets * 2; k += 1) { if (performance.now() > stop) { console.log(`no time left: ${device} sheet, go ${String(k)}`); break; } await sheetGo(TURNS[k % 4], device, k); }
  }
  table();
}

// ---------------------------------------------------------------------------------------------------------------------
async function wrong(name, device, how) {
  for (const which of ["before", "after"]) {
    const port = SITES[which]; const who = await person(device);
    try {
      await net(port, `rtt=${String(DEVICES[device].rtt)}&down=0`); const t = await tab(who.context, device);
      const say = (what, seen) => { const row = { name, which, what, ...seen, at: seen.at === undefined ? undefined : Math.round(seen.at - (seen.pressed ?? 0)), pressed: undefined, plan: plansOf(t.files) }; add(row); console.log(`${name} | ${which} | ${what}: ${seen.src !== undefined ? `drawing ${seen.src} after ${String(row.at)} ms` : seen.says !== undefined ? `says "${seen.says}" after ${String(row.at)} ms` : `still "${String(seen.waiting)}" after ${String(row.at)} ms`} [${row.plan.join(", ")}]`); };
      await how({ which, port, ...t, context: who.context, device, say, go: async (path = "/hallkeeper/rooms", room = "Grand Hall", limit = 90_000) => { await t.page.goto(address(port, path), { waitUntil: "commit", timeout: 90_000 }); return drawing(t.page, room, limit); },
        pick: async (room) => { t.files.clear(); await press(t.page, device, roomButton(t.page, room)); } });
    } catch (e) { add({ name, which, what: "went wrong", says: String(e.message).slice(0, 300) }); console.log(`${name} | ${which} | WENT WRONG ${String(e.message).split("\n")[0].slice(0, 200)}`); } finally { await net(port, "down=0"); await who.done(); }
  }
}
if (part === "conditions") {
  const view = (page, name) => page.getByRole("group", { name: "Plan version" }).getByRole("button", { name });
  const offline = (cdp, d, off) => cdp.send("Network.emulateNetworkConditions", line(DEVICES[d], off));
  // A server that sends half of a drawing and then breaks the connection, as a line does that is lost on the way.
  const HALF = 5760; const half = http2.createSecureServer({ key: readFileSync(`${HOME}/bench/cert/key.pem`), cert: readFileSync(`${HOME}/bench/cert/cert.pem`) }); half.on("error", (e) => { console.log(`half: ${e.message}`); }); half.on("session", (one) => { one.on("error", () => undefined); });
  half.on("stream", (stream, headers) => { stream.on("error", () => undefined); const body = readFileSync(join(TREE, "packages/web/public", new URL(headers[":path"], "https://x").pathname)); stream.respond({ ":status": 200, "content-type": headers[":path"].endsWith(".png") ? "image/png" : "image/webp", "content-length": body.length, "cache-control": "no-store" }); stream.write(body.subarray(0, Math.floor(body.length / 2))); setTimeout(() => { stream.session?.destroy(); }, 400); });
  await new Promise((done) => { half.listen(HALF, "127.0.0.1", done); });
  const breaks = async (page, times) => { let n = 0; await page.route("**/room-plans/cleaned/**", (r) => { n += 1; return n <= times ? r.continue({ url: r.request().url().replace(/:\d+\//u, `:${String(HALF)}/`) }) : r.continue(); }); };
  await wrong("the connection breaks halfway through, then works again", "phone", async ({ page, device, go, pick, say }) => {
    await go(); await breaks(page, 1); await pick("Saloon"); say("press Saloon", await drawing(page, "Saloon", 15_000)); await press(page, device, view(page, "Original")); say("press Original", await drawing(page, "Saloon", 10_000)); await press(page, device, view(page, "Cleaned")); say("press Cleaned", await drawing(page, "Saloon", 15_000));
  });
  await wrong("the connection breaks halfway through, every time", "phone", async ({ page, device, which, go, pick, say }) => {
    await go(); await breaks(page, 99); await pick("Saloon"); say("press Saloon", await drawing(page, "Saloon", 15_000)); await page.screenshot({ path: `${RESULTS}/broken-${which}.png` }); await press(page, device, view(page, "Original")); say("press Original", await drawing(page, "Saloon", 10_000));
  });
  await wrong("the connection breaks halfway through, then nothing answers", "phone", async ({ page, device, which, port, go, pick, say }) => {
    await go(); await breaks(page, 1); await net(port, "down=1"); await pick("Saloon"); say("10 s later", await drawing(page, "Saloon", 10_000)); await page.screenshot({ path: `${RESULTS}/silent-${which}.png` }); await net(port, "down=0"); say("the line lives again, 5 s later", await drawing(page, "Saloon", 5000)); await press(page, device, view(page, "Original")); say("press Original", await drawing(page, "Saloon", 10_000)); await press(page, device, view(page, "Cleaned")); say("press Cleaned", await drawing(page, "Saloon", 15_000));
  });
  await wrong("the answer never comes", "phone", async ({ page, port, go, pick, say }) => { await go(); await net(port, "down=1"); await pick("Saloon"); say("15 s later", await drawing(page, "Saloon", 15_000)); });
  for (const [what, answer] of [["404", { status: 404, contentType: "text/html", body: "not here" }], ["the app's page instead", { status: 200, contentType: "text/html", body: "<!doctype html><title>x</title>" }]]) {
    await wrong(`the light copy is missing on the server (${what})`, "phone", async ({ page, go, pick, say }) => { await page.route("**/room-plans/cleaned/ladder/**", (r) => r.fulfill(answer)); say("page", await go()); await pick("Saloon"); say("press Saloon", await drawing(page, "Saloon")); });
  }
  await wrong("neither the copy nor the PNG is there", "phone", async ({ page, go, say }) => { await page.route("**/room-plans/cleaned/**", (r) => r.fulfill({ status: 404, body: "not here" })); say("page", await go()); await press(page, "phone", view(page, "Original")); say("press Original", await drawing(page, "Grand Hall")); });
  await wrong("no line at all, app open", "phone", async ({ page, cdp, device, go, pick, say }) => {
    await go(); await pick("Saloon"); await drawing(page, "Saloon"); await offline(cdp, device, true);
    await pick("Grand Hall"); say("a room seen before", await drawing(page, "Grand Hall", 8000)); await pick("Reception Room"); say("a room not seen yet", await drawing(page, "Reception Room", 8000));
  });
  await wrong("a very slow line (0.2 Mbit/s, 600 ms)", "faint", async ({ page, cdp, device, go, pick, say }) => { await cdp.send("Network.emulateNetworkConditions", line(DEVICES.phone)); await go(); await offline(cdp, device, false); await pick("Saloon"); say("press Saloon", await drawing(page, "Saloon", 90_000)); });
  await wrong("three rooms pressed in a row", "oldphone", async ({ page, go, say }) => {
    await go(); for (const room of ["Saloon", "Reception Room", "Robert Adam Room"]) await roomButton(page, room).dispatchEvent("click"); say("the last one", await drawing(page, "Robert Adam Room")); await rest_(6000); say("six seconds later", await drawing(page, "Robert Adam Room"));
  });
  // The processor's share: one PNG and one copy after another, decoded and drawn on the page's own thread, six times slower, ten times each.
  { const who = await person("oldphone"); await net(SITES.after, "rtt=0"); const { page, cdp } = await tab(who.context, "oldphone", { slow: false }); await page.goto(address(SITES.after, "/hallkeeper/rooms"), { waitUntil: "load" }); await drawing(page, "Grand Hall"); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    for (const [room, wide] of [["grand-hall", 1551], ["saloon", 1133], ["robert-adam-room", 1254], ["reception-room", 1088], ["south-gallery", 1131]]) {
      const ms = await page.evaluate(async ([png, webp]) => { const blobs = await Promise.all([png, webp].map(async (u) => (await fetch(u)).blob())); const out = [[], []];
        for (let k = 0; k < 20; k += 1) { const url = URL.createObjectURL(blobs[k % 2]); const img = new Image(); await new Promise((done) => { img.onload = done; img.src = url; }); const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext("2d", { willReadFrequently: true }); const from = performance.now(); x.drawImage(img, 0, 0); x.getImageData(0, 0, 1, 1); out[k % 2].push(performance.now() - from); URL.revokeObjectURL(url); } return out; }, [`/room-plans/cleaned/${room}.png`, `/room-plans/cleaned/ladder/${room}-${String(wide)}.webp`]);
      const s = (l) => `${middle(l).toFixed(0)} ms (${Math.min(...l).toFixed(0)}-${Math.max(...l).toFixed(0)})`; add({ name: "decode, processor 6 times slower", room, ms }); console.log(`decode, processor 6 times slower | ${room}: PNG ${s(ms[0])}, copy ${s(ms[1])}`);
    } await who.done(); }
  half.close(); half.unref();
}

if (part === "looks") {
  const boxes = {};
  for (const device of ["phone", "office", "large"]) for (const which of ["before", "after"]) {
    const who = await person(device); const port = SITES[which]; await net(port, "rtt=0&down=0");
    try {
      const { page, cdp } = await tab(who.context, device, { slow: false }); const image = page.locator("img.hk-room-reference-image, img.hk-room-reference-cropped-image"); let asked = 0; page.on("response", (r) => { if (!r.url().startsWith(address(port + 1, "").replace("site.", "api."))) return; asked += 1; if (r.status() >= 400) console.log(`looks ${device} ${which}: ${String(r.status())} for ${new URL(r.url()).pathname}`); });
      for (const [slug, room] of [["grand-hall", "Grand Hall"], ["saloon", "Saloon"], ["robert-adam-room", "Robert Adam Room"], ["reception-room", "Reception Room"], ["north-gallery", "North Gallery"], ["south-gallery", "South Gallery"]]) {
        await page.goto(address(port, `/hallkeeper/rooms?room=${slug}`), { waitUntil: "load" }); const seen = await drawing(page, room, 20_000); await rest_(4000);
        if (seen.src === undefined) { console.log(`looks ${device} ${which} ${slug}: NO DRAWING | ${(await page.locator("main").first().innerText()).replace(/\s+/gu, " ").slice(0, 300)}`); await page.screenshot({ path: `${RESULTS}/missing-${slug}-${device}-${which}.png` }); }
        const box = async () => image.evaluate((i) => { const b = i.getBoundingClientRect(); return [b.x, b.y + scrollY, b.width, b.height].map((v) => Math.round(v * 100) / 100).join(" ") + ` | ${i.alt}`; });
        (boxes[which] ??= {})[`${device} ${slug}`] = await box();
        (boxes[`${which}-tree`] ??= {})[`${device} ${slug}`] = await page.locator("main").first().ariaSnapshot();
        await page.screenshot({ path: `${RESULTS}/rooms-${slug}-${device}-${which}.png`, fullPage: true });
        await image.screenshot({ path: `${RESULTS}/drawing-${slug}-${device}-${which}.png` });
        if (slug === "grand-hall" && device === "office") await page.pdf({ path: `${RESULTS}/print-${which}.pdf`, format: "A4", printBackground: true }).catch((e) => { console.log(`no print: ${String(e.message).slice(0, 200)}`); });
        if (device === "phone") {
          // Fingers apart as far as the browser goes, five times, on a piece of the drawing with a letter in it: drawn anew at that size, as the browser does.
          const at = await image.evaluate((i) => { const b = i.getBoundingClientRect(); return { x: b.x + b.width * 0.01, y: b.y + scrollY + b.height * 0.36 }; });
          const { data } = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...at, width: 78, height: 78, scale: 5 } }); writeFileSync(`${RESULTS}/zoom5-${slug}-${which}.png`, Buffer.from(data, "base64"));
        }
        await press(page, device, page.getByRole("group", { name: "Plan version" }).getByRole("button", { name: "Original" })); await drawing(page, room); boxes[which][`${device} ${slug} original`] = await box();
        boxes[which][`${device} ${slug} links`] = await page.locator(".hk-room-reference a").evaluateAll((l) => l.map((a) => `${a.textContent.trim()} -> ${a.getAttribute("href")}${a.hasAttribute("download") ? " (download)" : ""}`).join("; "));
      }
      const button = await openSheet(page, port); await press(page, device, button); await drawing(page, "Grand Hall"); await rest_(400);
      boxes[which][`${device} sheet`] = await image.evaluate((i) => { const b = i.getBoundingClientRect(); return `${String(Math.round(b.width * 100) / 100)} ${String(Math.round(b.height * 100) / 100)}`; });
      await page.screenshot({ path: `${RESULTS}/sheet-${device}-${which}.png` }); console.log(`looks ${device} ${which}: ${String(asked)} questions to the API`);
    } catch (e) { console.log(`looks ${device} ${which} WENT WRONG ${String(e.message).split("\n")[0].slice(0, 200)}`); } finally { await who.done(); }
  }
  let same = 0; const other = [];
  for (const kind of ["", "-tree"]) for (const [k, v] of Object.entries(boxes[`before${kind}`] ?? {})) if (v === boxes[`after${kind}`]?.[k]) same += 1; else other.push(`${k}${kind}: ${v} -> ${boxes[`after${kind}`]?.[k]}`);
  console.log(`places, sizes, words for a screen reader and links: ${String(same)} the same, ${String(other.length)} different${other.length ? `\n${other.join("\n")}` : ""}`); console.log(JSON.stringify(boxes.after, null, 1));
  writeFileSync(`${RESULTS}/looks.json`, JSON.stringify(boxes, null, 1));
}
