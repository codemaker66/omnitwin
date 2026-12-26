// What every page says when the line to the API dies, without a word, as the page opens; and whether its way to try again works.
//   node dead.mjs <label> <built site> <folder for pictures and dead.json> <seconds to watch> [press]
// The site is built with VITE_API_URL=https://api.localhost:48445, which is the relay below: it can go silent, so that what stands open carries
// nothing more in either direction, with no end and no reset. New lines work, as after a change from wifi to mobile data.
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";

const web = resolve(".");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const load = (file) => import(pathToFileURL(join(web, "scripts/page-moves", file)).href);
const { startServer, SITE } = await load("server.mjs");
const { SEED_USER } = await load("moves.mjs");
const { LAYOUT, EVENT } = await load("sample-answers.mjs");

const [label, distArg, outArg, watchArg, press] = process.argv.slice(2);
const OUT = resolve(outArg);
const WATCH_S = Number(watchArg);
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const id = (block, n) => `${String(block)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const PLATFORM = { ...SEED_USER, platformRole: "admin" };
const CLIENT = { ...SEED_USER, role: "client", venueId: null };
const TOKEN = "lab0token0that0nobody0has0given0out0000000000";
const desk = (view, more = "") => [`/dashboard?view=${view}${more}`, SEED_USER];
/** id: [address, who is signed in]. The old planner and the pages in 3D are left out: they have their own waiting. */
const PAGES = {
  "enquiries": desk("enquiries"), "pipeline": desk("pipeline"), "reviews": desk("reviews"), "analytics": desk("analytics"),
  "proposals": desk("proposals"), "pricing-desk": desk("pricing"), "clients": desk("search"), "loadouts": desk("loadouts"),
  "settings": desk("settings"), "team": desk("team"), "inventory": desk("inventory"), "rota": desk("rota"),
  "one-enquiry": desk("enquiries", `&enquiry=${id(1, 1)}`), "one-proposal": desk("proposals", `&proposal=${id(8, 1)}`), "one-deal": desk("pipeline", `&opportunity=${id(9, 1)}`),
  "diary": ["/diary", SEED_USER], "day-board": ["/hallkeeper/today", SEED_USER], "room-plans": ["/hallkeeper/rooms", SEED_USER], "sheet": [`/hallkeeper/${LAYOUT}`, SEED_USER],
  "event-day": [`/ops/events/${EVENT}`, SEED_USER], "handoff": [`/ops/handoff/${id(4, 1)}`, SEED_USER], "architect": ["/event-architect", SEED_USER], "preview": [`/proposal-preview/${id(8, 1)}`, SEED_USER],
  "clients-and-access": ["/dashboard?view=onboarding", PLATFORM], "admin": ["/dashboard?view=admin", PLATFORM], "stuck-work": ["/dashboard?view=stuckWork", PLATFORM],
  "capture-intake": ["/dev/capture-intake", PLATFORM], "asset-status": ["/dev/assets/rooms", PLATFORM],
  "client-home": ["/events", CLIENT], "client-event": [`/events/${EVENT}`, CLIENT], "allergy-notes": ["/account/allergy-notes", CLIENT],
  "proposal": ["/proposal/LABCODE1", null], "proposal-link": [`/proposal-share/${TOKEN}`, null], "supplier-link": [`/supplier-share/${TOKEN}`, null], "plan-link": [`/plan-view/${TOKEN}`, null],
  "guests": ["/plan/LABCD2/guests", null], "guests-paper": ["/plan/LABCD2/guests/paper", null], "pricing": ["/pricing", null], "sheet-check": ["/sheet-check", null],
  "deposit-return": ["/deposit-return", null], "captures": ["/captures/grand-hall", null],
};

// --- the line -----------------------------------------------------------------------------------------------------------
const lines = new Set();
const relay = net.createServer((near) => {
  const far = net.connect(48444, "127.0.0.1");
  const line = { dead: false };
  lines.add(line);
  near.on("data", (bytes) => { if (!line.dead) far.write(bytes); });
  far.on("data", (bytes) => { if (!line.dead) near.write(bytes); });
  for (const [one, other] of [[near, far], [far, near]]) {
    one.on("error", () => undefined);
    one.on("close", () => { lines.delete(line); if (!line.dead) other.destroy(); });
  }
});
await new Promise((ok) => { relay.listen(48445, "127.0.0.1", ok); });
const API = "https://api.localhost:48445";
const server = await startServer({ dist: resolve(distArg), publicDir: join(web, "public") });
server.setNet({ rtt: 5, apiMs: 10, plantMs: 0, refuse: null });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] });

/** What somebody looking at the page is told: what still turns, what can be pressed to ask again, and any line that speaks of a failure. */
const look = () => {
  const seen = (el) => { const box = el.getBoundingClientRect(), style = getComputedStyle(el); return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && Number(style.opacity) > 0.01; };
  const words = (el) => (el.innerText ?? el.textContent ?? "").replace(/\s+/gu, " ").trim();
  const once = (list) => [...new Set(list.filter((one) => one !== ""))];
  const turning = [...document.querySelectorAll(".vv-activity-status, .vv-activity-indicator, [aria-busy=true]")].filter(seen)
    .map((el) => (words(el.closest(".vv-activity-status") ?? el) || `(${el.getAttribute("class") ?? el.tagName})`).slice(0, 90));
  const keys = [...document.querySelectorAll("button, a")].filter(seen).map((el) => words(el) || el.getAttribute("aria-label") || "").filter((name) => /\b(?:again|retry|reload|refresh)\b/iu.test(name)).map((name) => name.slice(0, 60));
  const all = (document.body.innerText ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const waiting = all.filter((line) => /^(?:Loading|Opening|Checking|Reading|Looking|Fetching|Getting|Finding|Counting)\b.*…$/u.test(line)).map((line) => line.slice(0, 90));
  const said = all.filter((line) => /no answer|could ?n.t|could not|unable to|failed|did not|didn.t|went wrong|not known|unavailable|can(?:no|.)t be|connection|not answered here/iu.test(line)).map((line) => line.slice(0, 220));
  const unanswered = all.filter((line) => /no answer came/iu.test(line)).length;
  return { waiting: once([...turning, ...waiting]), keys: once(keys), said: once(said), unanswered, text: all.join(" | ").slice(0, 1800) };
};

const results = {};
// ONLY names the pages to open, and PHONE=1 opens them as a phone shows them.
const only = (process.env.ONLY ?? "").split(",").filter((name) => name !== "");
const ids = Object.keys(PAGES).filter((name) => only.length === 0 || only.includes(name));
if (only.some((name) => !(name in PAGES))) throw new Error(`no such page in ${only.join()}`);
for (let from = 0; from < ids.length; from += 8) {
  const group = ids.slice(from, from + 8);
  const open = await Promise.all(group.map(async (name) => {
    const [address, user] = PAGES[name];
    const context = await browser.newContext({ viewport: process.env.PHONE === "1" ? { width: 390, height: 844 } : { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    const page = await context.newPage(); page.setDefaultTimeout(15_000);
    if (user !== null) await page.addInitScript((who) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: who });
      localStorage.setItem(`venviewer:diary-welcome-seen:${who.id}`, "1");
    }, user);
    const asked = [], threw = [];
    page.on("request", (request) => { if (request.url().startsWith(API) && request.method() !== "OPTIONS") asked.push({ at: Date.now(), what: `${request.method()} ${request.url().slice(API.length)}`.slice(0, 110) }); });
    page.on("pageerror", (error) => { threw.push(String(error).slice(0, 200)); });
    // A small page of the site opens the line to the API, as any visit before this one has.
    await page.goto(`${SITE}/privacy`, { waitUntil: "commit" });
    return { name, address, context, page, asked, threw };
  }));
  await sleep(2_500);
  // The last word on each line is a moment old: a browser that hears nothing for longer than ten seconds would test the line by itself.
  await Promise.all(open.map(({ page }) => page.evaluate((api) => fetch(`${api}/venues`).then((answer) => answer.text()).then(() => undefined), API)));
  for (const line of lines) line.dead = true;
  const diedAt = Date.now();
  await Promise.all(open.map(async (one) => {
    const { name, address, context, page, asked, threw } = one;
    asked.length = 0;
    const got = { address, changes: [], asked: 0, first: null, repeats: [], end: null, press: null, threw };
    results[name] = got;
    try {
      await page.goto(SITE + address, { waitUntil: "commit" });
      let last = "";
      while (Date.now() - diedAt < WATCH_S * 1000) {
        const now = await page.evaluate(look).catch(() => null);
        if (now !== null) {
          const seen = JSON.stringify([now.waiting, now.keys, now.said]);
          if (seen !== last) { got.changes.push({ at: (Date.now() - diedAt) / 1000, waiting: now.waiting, keys: now.keys, said: now.said }); last = seen; }
          got.end = now;
        }
        await sleep(1_000);
      }
      got.looks = asked.filter(({ what }) => what.endsWith("/health/live")).length; got.asked = asked.length - got.looks; got.first = asked.length === 0 ? null : (asked[0].at - diedAt) / 1000;
      const counts = new Map(); for (const { what } of asked) counts.set(what, (counts.get(what) ?? 0) + 1);
      got.repeats = [...counts].filter(([, times]) => times > 1).map(([what, times]) => `${what} x${String(times)}`);
      await page.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled" }).catch(() => undefined);
      const key = got.end?.keys.find((word) => /^(?:retry.*|reload.*|refresh.*|(?:try|read|load|check|count|ask|look|open)\b.*\bagain)$/iu.test(word));
      if (press === "press" && key !== undefined) {
        // The very key that was seen, whatever else its name may say to a screen reader.
        const seen = await page.evaluateHandle((wanted) => [...document.querySelectorAll("button, a")].find((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 1 && box.height > 1 && ((el.innerText ?? "").replace(/\s+/gu, " ").trim() || el.getAttribute("aria-label") || "").slice(0, 60) === wanted;
        }) ?? null, key);
        const pressedAt = Date.now(), before = JSON.stringify([got.end.said, got.end.waiting]);
        await seen.asElement().click();
        got.press = { key, after: null, said: [], waiting: [] };
        while (Date.now() - pressedAt < 40_000) {
          await sleep(400);
          const now = await page.evaluate(look).catch(() => null);
          if (now === null) continue;
          got.press.said = now.said; got.press.waiting = now.waiting; got.press.text = now.text.slice(0, 500);
          // A page may have several parts without an answer, each with a key of its own: this press mends its own part.
          const mended = got.end.unanswered > 0 ? now.unanswered < got.end.unanswered : JSON.stringify([now.said, now.waiting]) !== before;
          if (mended && now.waiting.length <= got.end.waiting.length) { got.press.after = (Date.now() - pressedAt) / 1000; break; }
        }
        await page.screenshot({ path: join(OUT, `${name}-pressed.png`), animations: "disabled" }).catch(() => undefined);
      }
    } catch (error) { got.wrong = String(error).slice(0, 300); }
    await context.close();
  }));
}

// --- what was seen --------------------------------------------------------------------------------------------------------
const quoted = (list) => (list.length === 0 ? "nothing" : list.slice(0, 5).map((one) => `"${one}"`).join(", "));
let still = 0, silent = 0, unanswered = 0; const opened = [];
for (const [name, got] of Object.entries(results)) {
  const end = got.end ?? { waiting: [], keys: [], said: [], text: "" };
  const words = got.changes.find(({ said }) => said.length > 0)?.at ?? null;
  if (end.waiting.length > 0) still += 1;
  if (end.waiting.length === 0 && end.said.length === 0 && got.asked > 0) silent += 1;
  // The last moment at which anything a person is told changed: from then on the page stood as it stands.
  const settled = got.changes.at(-1)?.at ?? 0, looks = got.looks ?? 0;
  if ((end.unanswered ?? 0) > 0) unanswered += 1; else if (got.asked > 0 && end.waiting.length === 0) opened.push(settled);
  console.log(`${label} | ${name} | asked ${String(got.asked)}, first after ${got.first === null ? "-" : got.first.toFixed(1)} s${got.repeats.length > 0 ? `, again: ${got.repeats.slice(0, 6).join("; ")}` : ""} | tiny questions ${String(looks)} | as it stands since ${settled.toFixed(1)} s | after ${String(WATCH_S)} s still waiting: ${quoted(end.waiting)} | said${words === null ? "" : ` from ${words.toFixed(0)} s`}: ${quoted(end.said)} | keys: ${quoted(end.keys)}${got.press === null ? "" : ` | pressed "${got.press.key}": ${got.press.after === null ? `NOT THERE after 40 s, waiting ${quoted(got.press.waiting)}, said ${quoted(got.press.said)}` : `answered after ${got.press.after.toFixed(1)} s, said ${quoted(got.press.said)}`}`}${got.threw.length > 0 ? ` | THREW ${got.threw[0]}` : ""}${got.wrong === undefined ? "" : ` | WRONG ${got.wrong}`}`);
}
console.log(`${label}: ${String(Object.keys(results).length)} pages; ${String(still)} still waiting after ${String(WATCH_S)} s; ${String(silent)} say nothing of it; ${String(unanswered)} say that no answer came; ${String(opened.length)} that ask the API stand open by themselves, ${opened.length === 0 ? "-" : `${Math.min(...opened).toFixed(1)} to ${Math.max(...opened).toFixed(1)}`} s after the line died`);
writeFileSync(join(OUT, "dead.json"), JSON.stringify(results, null, 1));

// All of them on a few sheets, to be looked at.
const { readFileSync, existsSync } = await import("node:fs");
const sheet = await browser.newPage({ viewport: { width: 1920, height: 1500 } });
for (const kind of ["", "-pressed"]) {
  const pictures = ids.filter((name) => existsSync(join(OUT, `${name}${kind}.png`)));
  for (let from = 0; from < pictures.length; from += 9) {
    await sheet.setContent(`<style>body{margin:8px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font:16px sans-serif}img{width:100%;border:1px solid #888}</style>${pictures.slice(from, from + 9).map((name) => `<div>${name}${kind}<img src="data:image/png;base64,${readFileSync(join(OUT, `${name}${kind}.png`)).toString("base64")}"></div>`).join("")}`);
    await sheet.screenshot({ path: join(OUT, `sheet${kind}-${String(from / 9 + 1)}.png`), fullPage: true });
  }
}
await browser.close(); relay.close(); await server.stop().catch(() => undefined);
process.exit(0);
