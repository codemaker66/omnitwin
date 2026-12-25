// Drives one try: opens a page as a signed-in made-up person, lets its line die, writes down what the page says and when, presses "Try again" as a person would, and counts what reached the API.
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { HOME, RESULTS, TREE } from "./bench/home.mjs";
import { files, world } from "./world.mjs";
export const VENUE = "7a000000-0000-4000-8000-000000000001";
export const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
export const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const need = createRequire(`${TREE}/packages/web/package.json`); export const engines = need(process.env.TENX_PW ?? "@playwright/test");
export const pg = createRequire(`${process.env.TENX_PG ?? TREE}/packages/api/package.json`)("pg");
const began = performance.now(); export const clock = () => ((performance.now() - began) / 1000).toFixed(0);
export const s1 = (ms) => (ms === null || ms === undefined ? "-" : (ms / 1000).toFixed(1));

/** What each page asks first, and what stands when it is there. */
export const PAGES = {
  rooms: { path: "/hallkeeper/rooms", main: (p) => p === `/venues/${VENUE}`, there: ".hk-room-plans-workspace" },
  dayboard: { path: "/hallkeeper/today", main: (p) => /\/calendar\?/u.test(p), there: ".dayboard-room, .dayboard-rest" },
  diary: { path: "/diary", main: (p) => /\/calendar\?/u.test(p), there: ".diary-block, .diary-overview-booking, .diary-agenda-booking" },
  enquiries: { path: "/dashboard?view=enquiries", main: (p) => /^\/enquiries\?/u.test(p) && !/[?&]limit=1(&|$)/u.test(p), there: "[data-enquiry-id]" },
  client: { path: null, main: (p) => /^\/clients\/file\//u.test(p), there: ".cl-line" },
  sheet: { path: null, main: (p) => /^\/hallkeeper\/[0-9a-f-]+\/v2/u.test(p), there: ".hk-row" },
  pricing: { path: "/dashboard?view=pricing", main: (p) => /^\/venues\/[0-9a-f-]+\/pricing-desk(\?|$)/u.test(p), there: "[data-testid=pricing-summary]" },
  pipeline: { path: "/dashboard?view=pipeline", main: (p) => /^\/(crm\/pipeline|opportunities)\b/u.test(p), there: '[data-testid^="opportunity-"]' },
};

/** Before the page's own scripts: the sign-in of the browser tests, the mends that are on, and a watcher that writes down what a person reads and can press, every quarter of a second. */
function inPage({ who, trial, silent, there }) {
  Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
  if (who !== null) Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: who });
  Object.defineProperty(window, "__TENX_TRIAL__", { value: trial }); Object.defineProperty(window, "__TENX_SILENT__", { value: silent });
  try { if (who !== null) localStorage.setItem(`venviewer:diary-welcome-seen:${who.id}`, "1"); } catch { /* a blank page has no storage */ }
  const w = { there, thereAt: null, says: [], again: [] }; window.__watch = w;
  const shown = (e) => e.getClientRects().length > 0;
  const words = (e) => (e?.innerText ?? "").replace(/\s+/gu, " ").trim();
  w.read = () => {
    const main = document.querySelector("main") ?? document.body; if (main === null) return "";
    const outside = [...document.querySelectorAll('[role="alert"], [role="status"], [aria-live]')].filter((e) => !main.contains(e) && shown(e)).map(words).filter((t) => t !== "");
    return words(main).slice(0, 1200) + (outside.length > 0 ? ` || beside it: ${[...new Set(outside)].join(" / ").slice(0, 300)}` : "");
  };
  w.presses = () => [...document.querySelectorAll("main button, button")].filter((b) => !b.disabled && shown(b) && /^(try( to \w+( it)?)? again|read( it)? again|reload|retry|load again|ask again)/iu.test(words(b) || (b.getAttribute("aria-label") ?? "")));
  let last = "";
  setInterval(() => {
    if (document.body === null) return;
    const now = Date.now();
    if (w.thereAt === null && w.there !== null && [...document.querySelectorAll(w.there)].some(shown)) w.thereAt = now;
    const said = w.read().slice(0, 420); if (said !== last) { last = said; if (w.says.length < 60) w.says.push([now, said]); }
    const again = w.presses().map((b) => words(b) || b.getAttribute("aria-label")); const was = w.again.at(-1)?.[1] ?? "";
    if (again.join("|") !== was) w.again.push([now, again.join("|")]);
  }, 250);
}

/** The made-up certificate is named to Chromium as a good one. Where it only overlooks it (TENX_TWO=1), it opens every line twice and keeps a spare one, as a browser does on a line that takes long to connect. */
const SPKI = `${HOME}/bench/cert/spki.txt`; const TRUSTED = existsSync(SPKI) && process.env.TENX_TWO === undefined;
/** Starts a browser and lets it settle: a new Chrome moves its lines about by itself in its first minute. */
export async function start(name = "chromium") {
  const browser = await engines[name].launch({ headless: true, ...(name === "chromium" ? { channel: process.env.TENX_CHANNEL ?? "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", "--disable-background-networking", ...(TRUSTED ? [`--ignore-certificate-errors-spki-list=${readFileSync(SPKI, "utf8").trim()}`] : [])] } : {}) });
  const since = performance.now();
  return { browser, name, settled: () => sleep(Math.max(0, Number(process.env.TENX_SETTLE ?? 80_000) - (performance.now() - since))) };
}
export const until = async (file) => { while (!existsSync(file)) await sleep(500); };
/** TENX_DEV=<port>: a small try against the development server instead of the two built sites. */
const dev = (port) => async (_path, apiAddress, whole) => { const r = await fetch(`http://127.0.0.1:${port}${whole}`, { headers: { accept: whole.includes(".") || whole.includes("@") ? "*/*" : "text/html" } }); if (!r.ok) return null; return { type: r.headers.get("content-type") ?? "text/plain", cache: "max-age=600", body: Buffer.from((r.headers.get("content-type") ?? "").match(/text|javascript|json|css/u) ? (await r.text()).replaceAll("https://api.localhost:5612", apiAddress) : await r.arrayBuffer()) }; };
export const builds = () => { if (process.env.TENX_DEV !== undefined) return { today: dev(process.env.TENX_DEV), trial: dev(process.env.TENX_DEV) }; const pub = `${TREE}/packages/web/public`; const config = `${TREE}/packages/web/vercel.json`; return { today: files(`${HOME}/build/before`, pub, config), trial: files(`${HOME}/build/after`, pub, config) }; };

/** Opens a page in surroundings of its own. variant: "today" = the version as it is; otherwise the letters of the mends that are on. */
export async function open({ browser, build, api, who, variant, path, there, fault = null, silent = Number(process.env.TENX_SILENT ?? 11_000), mobile = false, first = process.env.TENX_FIRST !== undefined }) {
  const w = await world({ read: variant === "today" ? build.today : build.trial, api }); w.fault = fault;
  const context = await browser.newContext({ ignoreHTTPSErrors: !TRUSTED || browser.browserType().name() !== "chromium", viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, timezoneId: "Europe/London", locale: "en-GB", serviceWorkers: "block" });
  const page = await context.newPage(); const errors = []; page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await page.addInitScript(inPage, { who, trial: variant === "today" ? "" : variant, silent, there });
  // Somebody who has been here before: the browser knows that both servers speak HTTP/2 and opens one line to each. On a first visit it opens a spare one too (TENX_FIRST=1, or first: true).
  if (!first) {
    await page.goto(`${w.site}/nothing-here.txt`, { timeout: 60_000 }); await page.evaluate((api) => fetch(`${api}/health/live`).then((r) => r.text()), w.api); await sleep(400); w.hangUp(); await sleep(100);
  }
  const opened = Date.now(); await page.goto(w.site + path, { waitUntil: "commit", timeout: 60_000 });
  // The page's own clock and this one are the same machine's.
  const wall = (t) => (t === null || t === undefined ? null : Math.round(t - performance.timeOrigin - w.faulted));
  const watch = () => page.evaluate(() => ({ thereAt: window.__watch.thereAt, says: window.__watch.says, again: window.__watch.again, now: window.__watch.read(), press: window.__watch.presses().map((b) => b.innerText.replace(/\s+/gu, " ").trim() || b.getAttribute("aria-label")) }));
  return { w, page, context, errors, opened, wall, watch, close: async () => { await context.close(); w.close(); } };
}

/** Waits for the content after a fault. "Try again" is pressed three seconds after it has come, as a person would, and again if it comes back; at most four times. */
export async function wait(t, limit = 150_000, press = true) {
  const presses = []; let since = null;
  while (t.w.faulted === null) { if (Date.now() - t.opened > Number(process.env.TENX_PATIENCE ?? 45_000)) return { ...(await t.watch()), notMet: true, presses }; await sleep(100); }
  for (;;) {
    const s = await t.watch();
    if (s.thereAt !== null && t.wall(s.thereAt) > 0) return { ...s, presses };
    if (performance.now() - t.w.faulted > limit) return { ...s, presses };
    if (s.press.length === 0) since = null; else since ??= Date.now();
    if (press && since !== null && Date.now() - since >= 3000 && presses.length < 4) {
      presses.push({ at: t.wall(Date.now()), what: s.press[0] }); since = null;
      await t.page.evaluate(() => { window.__watch.presses()[0]?.click(); }).catch(() => undefined);
    }
    await sleep(250);
  }
}
/** One line for the log and one row for the file. */
export function row(t, seen, more) {
  const asked = t.w.asked(); const tiny = asked.filter((r) => r.asks === "GET /health/live").length; const twice = {}; for (const r of asked) if (r.times > 1) twice[r.asks.replaceAll(VENUE, "<venue>").slice(0, 90)] = r.times;
  const said = seen.says.map(([at, words]) => [t.wall(at), words]);
  return { ...more, content: seen.thereAt === null || seen.notMet ? null : t.wall(seen.thereAt), notMet: seen.notMet, offered: seen.again.filter(([, what]) => what !== "").map(([at, what]) => [t.wall(at), what]), presses: seen.presses, tiny, lines: t.w.lines, asked: asked.length, refused: asked.filter((r) => r.status === 429).length, twice, atEnd: seen.now.slice(0, 700), says: said, errors: t.errors, log: t.w.log.map((r) => ({ ...r, at: r.at - Math.round((t.w.faulted ?? t.w.began) - t.w.began) })) };
}
/** Many tries side by side, begun one after another so that the machine is never asked for all at once. */
export async function pool(jobs, width, gap = 350) {
  const out = []; let next = 0; let gate = Promise.resolve();
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, async () => {
    while (next < jobs.length) { const mine = next; next += 1; const turn = gate; gate = turn.then(() => sleep(gap)); await turn;
      try { out[mine] = await jobs[mine](); } catch (e) { out[mine] = { wrong: String(e.message).split("\n")[0].slice(0, 300) }; console.log(`WENT WRONG: ${out[mine].wrong}`); } }
  }));
  return out;
}
export const keep = (name, rows) => { writeFileSync(`${RESULTS}/${name}.json`, JSON.stringify(rows, null, 1)); };
export const db = (name) => new pg.Pool({ host: "127.0.0.1", port: 55631, user: "postgres", password: "postgres", database: name, max: 3 });
/** A different made-up administrator for every try, so that nobody meets the limit of a hundred questions a minute for one person. */
export async function people(pool) {
  const { rows } = await pool.query("select id, n from tenx.team where v = 1 and role = 'admin' order by n"); let n = 0;
  return () => { const one = rows[n % rows.length]; n += 1; return { id: one.id, email: `team1.${String(one.n)}@example.test`, name: `Team Member ${String(one.n)}`, role: "admin", platformRole: "none", venueId: VENUE }; };
}
export async function known(pool) {
  const one = async (sql) => (await pool.query(sql)).rows.map((r) => r.id);
  return {
    client: (await one("select tenx.id('contact1', 1) as id"))[0],
    plan: (await one(`select c.id from configurations c join placed_objects p on p.configuration_id = c.id where c.venue_id = '${VENUE}' and c.review_status = 'draft' group by c.id order by count(*) desc, c.id limit 1`))[0],
    deals: await one(`select id from opportunities where venue_id = '${VENUE}' and stage in ('new', 'qualified', 'negotiation', 'proposal_sent') order by id limit 150`),
  };
}
/** Presses a place in the staff header, wherever it stands there (the menu "More" keeps its places in the page while it is shut). */
export const go = (page, label) => page.evaluate((label) => { const one = [...document.querySelectorAll('nav[aria-label="Staff dashboard"] a, nav[aria-label="Staff dashboard"] button')].find((e) => e.textContent.trim() === label); if (one === undefined) throw new Error(`no ${label} in the header`); one.click(); }, label);
export const pathOf = (name, ids) => name === "client" ? `/dashboard?view=search&client=contact:${ids.client}` : name === "sheet" ? `/hallkeeper/${ids.plan}` : PAGES[name].path;
