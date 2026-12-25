// The room plans page of today on an office computer, nothing slowed: one first visit, then a hundred more with the store kept, 50 as fast as they go and
// 50 kept under the API's limit of 100 requests a minute for one person. For every opening: what the page says, its console errors and every request.
// Beside them one go each of a bad answer about the venue: refused (429), a server error (500), cut off halfway, begun and then silent, and none at all.
//   node hundred.mjs --port=<site> --until=<seconds from now>
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http2 from "node:http2";
import { join } from "node:path";
import { HOME, RESULTS, TREE } from "./bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const port = Number(args.port); const SITE = `https://site.localhost:${String(port)}`; const API = `https://api.localhost:${String(port + 1)}`; const ODD = 5760;
const stop = performance.now() + Number(args.until) * 1000;
const VENUE = "7a000000-0000-4000-8000-000000000001";
const someone = (n, role, name) => ({ id: `7a000000-0000-4000-8000-0000000000${String(n)}`, email: `${name.toLowerCase().replace(" ", ".")}@example.test`, name, role, platformRole: "none", venueId: VENUE });
const ADMIN = someone(11, "admin", "Ada Admin"), MANAGER = someone(12, "manager", "Morag Manager");
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const began = performance.now(); const clock = () => `${((performance.now() - began) / 1000).toFixed(1)} s`;
mkdirSync(`${HOME}/scratch`, { recursive: true });
const rows = []; const keep = (row) => { rows.push(row); writeFileSync(`${RESULTS}/hundred.json`, JSON.stringify(rows, null, 1)); return row; };
/** When each request that counts for the administrator's limit was sent. */
const counted = [];

function inPage(who) {
  Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
  Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
  Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: who });
}
const profile = () => mkdtempSync(join(`${HOME}/scratch`, "p-"));
const browser = (store) => chromium.launchPersistentContext(store, { channel: "chromium", headless: true, viewport: { width: 1440, height: 900 }, timezoneId: "Europe/London", locale: "en-GB", serviceWorkers: "block",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8")}`, "--disable-background-networking"] });

async function tab(context, who) {
  const page = await context.newPage(); const cdp = await context.newCDPSession(page); const files = new Map(); const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 300)); }); page.on("pageerror", (e) => errors.push(`thrown: ${e.message.slice(0, 300)}`));
  cdp.on("Network.requestWillBeSent", (e) => { const api = e.request.url.startsWith(API); files.set(e.requestId, { url: e.request.url.replace(SITE, "").replace(API, "api:"), method: e.request.method, type: e.type, from: e.timestamp }); if (api && e.request.method !== "OPTIONS" && who === ADMIN) counted.push(performance.now()); });
  cdp.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (!f) return; f.kept = e.response.fromDiskCache === true; f.status = e.response.status; const h = Object.fromEntries(Object.entries(e.response.headers).map(([k, v]) => [k.toLowerCase(), v])); if (h["x-ratelimit-remaining"] !== undefined) { f.left = Number(h["x-ratelimit-remaining"]); f.reset = Number(h["x-ratelimit-reset"]); } });
  cdp.on("Network.requestServedFromCache", (e) => { const f = files.get(e.requestId); if (f) f.kept = true; });
  cdp.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) { f.bytes = e.encodedDataLength; f.ms = Math.round((e.timestamp - f.from) * 1000); } });
  cdp.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) { f.failed = e.errorText; f.ms = Math.round((e.timestamp - f.from) * 1000); } });
  await cdp.send("Network.enable"); await page.addInitScript(inPage, who);
  return { page, files, errors };
}
/** What stands on the page: the drawing, a notice, "could not load", or none of them after the time given. */
const outcome = (page, limit) => page.evaluate(async (l) => {
  for (const from = performance.now(); ;) {
    const img = document.querySelector("img.hk-room-reference-image, img.hk-room-reference-cropped-image");
    if (document.querySelector(".hk-room-reference-error") !== null) return { end: "the drawing could not load", at: Math.round(performance.now()) };
    if (document.querySelector(".hk-room-plans-notice") !== null) return { end: "a notice", at: Math.round(performance.now()) };
    if (img !== null && img.complete && img.naturalWidth > 0 && document.querySelector(".hk-room-reference-loading") === null) return { end: "the drawing", at: Math.round(performance.now()) };
    if (performance.now() - from > l) return { end: "NOTHING", at: Math.round(performance.now()) };
    await new Promise((done) => { setTimeout(done, 20); });
  }
}, limit);
const says = (page) => page.evaluate(() => {
  const main = document.querySelector("main"); const on = main ?? document.body; const shown = (e) => e.getClientRects().length > 0;
  return { region: main === null ? "body" : "main", words: on.innerText.replace(/\s+/gu, " ").trim().slice(0, 400), press: [...on.querySelectorAll("button:not([disabled]), a[href]")].filter(shown).map((e) => e.innerText.replace(/\s+/gu, " ").trim()).slice(0, 14) };
});
const requests = (files) => [...files.values()].map(({ from, ...f }) => f);
const apiOf = (files) => [...files.values()].filter((f) => f.url.startsWith("api:") && f.method !== "OPTIONS");
const bytesOf = (files) => [...files.values()].filter((f) => f.kept !== true).reduce((a, f) => a + (f.bytes ?? 0), 0);
const short = (files) => apiOf(files).map((f) => `${f.method} ${f.url.slice(4).replace(VENUE, "<venue>")} ${String(f.failed ?? f.status ?? "no answer")}${f.left === undefined ? "" : ` left ${String(f.left)}`} ${String(f.ms ?? "-")} ms`);

/** One opening of the page. */
async function opening(context, part, n, how, limit = 20_000) {
  const t = await tab(context, ADMIN);
  await t.page.goto(`${SITE}/hallkeeper/rooms`, { waitUntil: "commit", timeout: 30_000 });
  const seen = await outcome(t.page, limit); await sleep(60);
  const row = keep({ part, n, how, ...seen, ...(await says(t.page)), api: apiOf(t.files).length, bytes: bytesOf(t.files), errors: t.errors, requests: requests(t.files) });
  console.log(`${part} ${String(n)} | ${how} | ${row.end} ${String(row.at)} ms | ${String(row.api)} API requests, refused ${String(apiOf(t.files).filter((f) => f.status === 429).length)}, fewest left ${String(Math.min(...apiOf(t.files).map((f) => f.left ?? 999)))} | ${String(row.bytes)} bytes`);
  if (row.end !== "the drawing") {
    console.log(`    says: ${row.words}\n    to press: ${row.press.join(" | ")}\n    ${short(t.files).join("\n    ")}\n    console: ${t.errors.join(" / ")}`);
    if (rows.filter((r) => r.end !== "the drawing").length <= 4 || row.end === "NOTHING") await t.page.screenshot({ path: `${RESULTS}/${part}-${String(n)}.png` });
  }
  await t.page.close();
  return row;
}
const refused = (row) => row.end !== "the drawing";

// A server for the answers that break off or never come.
const odd = http2.createSecureServer({ key: readFileSync(`${HOME}/bench/cert/key.pem`), cert: readFileSync(`${HOME}/bench/cert/cert.pem`) }); odd.on("error", (e) => { console.log(`odd: ${e.message}`); }); odd.on("session", (one) => { one.on("error", () => undefined); });
odd.on("stream", (stream, headers) => {
  stream.on("error", () => undefined); const path = headers[":path"]; if (path === "/silent") return;
  stream.respond({ ":status": 200, "content-type": "application/json", "content-length": 900, "access-control-allow-origin": SITE, "access-control-allow-credentials": "true" }); stream.write(`{"data":{"id":"${VENUE}","name":"Journey Ho`);
  if (path === "/cut") setTimeout(() => { stream.session?.destroy(); }, 200);
});
await new Promise((done) => { odd.listen(ODD, "127.0.0.1", done); });
const VENUE_ASKED = `${API}/venues/${VENUE}`;
const to = (path) => (r) => r.continue({ url: `https://api.localhost:${String(ODD)}${path}` });
const answer = (status, body) => (r) => r.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": SITE, "access-control-allow-credentials": "true" }, body: JSON.stringify(body) });

const line = (name, what, seen, s, t) => { keep({ part: name, what, ...seen, ...s, errors: [...t.errors], requests: requests(t.files) }); console.log(`${name} | ${what} | ${seen.end} | says: ${s.words}\n    to press: ${s.press.join(" | ")}`); };
/** One bad answer: what the page says, whether it changes by itself, and what "Try again" does once the fault is over. */
async function bad(context, name, file, how) {
  try {
    const t = await tab(context, MANAGER); await t.page.route(VENUE_ASKED, how);
    await t.page.goto(`${SITE}/hallkeeper/rooms`, { waitUntil: "commit" });
    const seen = await outcome(t.page, 20_000); line(name, `after ${String(seen.at)} ms`, seen, await says(t.page), t); await t.page.screenshot({ path: `${RESULTS}/${file}.png` });
    await t.page.unroute(VENUE_ASKED); await sleep(4000); line(name, "4 s after the fault is over, nothing pressed", await outcome(t.page, 0), await says(t.page), t);
    const again = t.page.getByRole("button", { name: "Try again" });
    if (await again.count() === 0) { console.log(`${name} | NO "Try again"`); return; }
    await again.click(); await sleep(100); line(name, "Try again pressed", await outcome(t.page, 10_000), await says(t.page), t); await t.page.close();
  } catch (e) { console.log(`${name} | WENT WRONG ${String(e.message).split("\n")[0]}`); }
}
/** The two answers that never end: opened first, looked at after 20 s and again when all else is done. */
const quiet = await browser(profile()); const waiting = [];
for (const [name, file, path] of [["no answer about the venue ever comes", "never", "/silent"], ["the answer begins and then the line is silent", "begun", "/begun"]]) {
  const t = await tab(quiet, MANAGER); await t.page.route(VENUE_ASKED, to(path)); await t.page.goto(`${SITE}/hallkeeper/rooms`, { waitUntil: "commit" }); waiting.push({ name, file, t, from: performance.now() });
}
const look = async (last) => {
  for (const { name, file, t, from } of waiting) {
    const after = () => `${((performance.now() - from) / 1000).toFixed(0)} s after opening`;
    await t.page.bringToFront(); line(name, after(), await outcome(t.page, 0), await says(t.page), t); await t.page.screenshot({ path: `${RESULTS}/${file}-${last ? "end" : "20s"}.png` });
    if (!last) continue;
    console.log(`    the venue's request: ${JSON.stringify(requests(t.files).filter((f) => f.url.includes(`/venues/${VENUE}`) && !f.url.slice(4).includes("?")).slice(0, 4))}`);
    await t.page.unroute(VENUE_ASKED); await sleep(3000); line(name, "3 s after the API answers others again, nothing pressed", await outcome(t.page, 0), await says(t.page), t);
    await t.page.reload({ waitUntil: "commit" }); line(name, "page loaded again", await outcome(t.page, 10_000), await says(t.page), t);
  }
};
const at20 = sleep(20_000).then(() => look(false));

/** A real refusal by the limit, held open: 20 s without a press, a press while the limit still stands, and one after it. */
async function held() {
  const context = await browser(profile());
  try {
    const t = await tab(context, ADMIN); await t.page.goto(`${SITE}/hallkeeper/rooms`, { waitUntil: "commit" }); const from = performance.now();
    const name = "refused by the limit (429)"; const seen = await outcome(t.page, 20_000);
    const asked = apiOf(t.files).find((f) => f.url.endsWith(`/venues/${VENUE}`)); line(name, `after ${String(seen.at)} ms, over in ${String(asked?.reset)} s`, seen, await says(t.page), t); console.log(`    ${short(t.files).join("\n    ")}`);
    if (seen.end === "the drawing") { holding = null; return; } // the minute was over just then: the next refusal tries again
    const again = t.page.getByRole("button", { name: "Try again" }); await again.click(); await sleep(100); line(name, "Try again pressed at once", await outcome(t.page, 5000), await says(t.page), t);
    await sleep(Math.max(0, 20_000 - (performance.now() - from))); line(name, "20 s after opening", await outcome(t.page, 0), await says(t.page), t); await t.page.screenshot({ path: `${RESULTS}/refused-20s.png` });
    await sleep(Math.max(0, ((asked?.reset ?? 60) + 2) * 1000 - (performance.now() - from))); line(name, "the limit is over, nothing pressed", await outcome(t.page, 0), await says(t.page), t);
    await again.click(); await sleep(100); line(name, "Try again pressed after the limit", await outcome(t.page, 10_000), await says(t.page), t);
  } catch (e) { console.log(`held | WENT WRONG ${String(e.message).split("\n")[0]}`); } finally { await context.close(); }
}

const store = profile(); let holding = null;
{ const context = await browser(store); await opening(context, "first", 1, "nothing kept"); await context.close(); }
/** Fifty openings with the store kept: the browser started again, then a second tab in the same browser, as in the run where one drawing never came. */
async function half(part, pace) {
  let done = 0;
  while (done < 50 && performance.now() < stop - 12_000) {
    const context = await browser(store);
    for (const how of ["browser started again", "second tab of that browser"]) {
      if (pace) while (counted.filter((x) => performance.now() - x < 62_000).length > 88 && performance.now() < stop - 12_000) await sleep(200);
      if (performance.now() >= stop - 12_000) break;
      done += 1; const row = await opening(context, part, done, how);
      if (!pace && holding === null && refused(row)) holding = held();
    }
    await context.close();
  }
  const mine = rows.filter((r) => r.part === part); const sum = (f) => mine.filter(f).length;
  console.log(`${part}: ${String(mine.length)} openings by ${clock()}, the drawing ${String(sum((r) => r.end === "the drawing"))}, a notice ${String(sum((r) => r.end === "a notice"))}, the drawing could not load ${String(sum((r) => r.end === "the drawing could not load"))}, NOTHING in 20 s ${String(sum((r) => r.end === "NOTHING"))}; API requests an opening ${String(Math.min(...mine.map((r) => r.api)))} to ${String(Math.max(...mine.map((r) => r.api)))}`);
}
await half("fast", false);
const others = (async () => {
  const context = await browser(profile());
  await bad(context, "a server error (500)", "error500", answer(500, { error: "Internal server error.", code: "INTERNAL_ERROR" }));
  await bad(context, "a bare 502 from in front of the API", "error502", answer(502, {}));
  await bad(context, "the answer is cut off halfway", "cut", to("/cut"));
  await context.close();
})();
await half("paced", true);
await others; await holding; await at20; await look(true);
await quiet.close(); odd.close();
console.log(`all done after ${clock()}`); process.exit(0);
