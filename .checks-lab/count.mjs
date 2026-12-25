// How often does each page ask the API? The live API takes 100 requests a minute from one signed-in person and refuses the rest.
// node count.mjs <name=built site> [<name=built site> …]: each built site in turn, the same presses, every request counted at the server.
//   opened     the page opened by its own address, until 4 s after it stands
//   pressed    the link to it pressed on the page before (a finger on the phone, a mouse on the desk), until 4 s after it stands
//   crossed    the mouse drawn slowly over every link of the staff header, nothing pressed
//   scrolled   a finger landing on a link and drawn away from it, as in scrolling, ten times
//   round      desk, Diary, Day Board, sheet and back, once round, as quickly as the pages stand
// Preflights are not counted: the API's limit does not count them either.
import http2 from "node:http2";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const web = resolve(".");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const load = (file) => import(pathToFileURL(join(web, "scripts/page-moves", file)).href);

// server.mjs starts the site first and the API second: the second server's streams are the API's requests.
let started = 0; let asked = [];
const make = http2.createSecureServer;
http2.createSecureServer = (...args) => {
  const server = make(...args); const mine = started; started += 1;
  if (mine % 2 === 1) server.on("stream", (_stream, headers) => { if (headers[":method"] !== "OPTIONS") asked.push(`${headers[":method"]} ${headers[":path"]}`); });
  return server;
};
const { startServer, SITE } = await load("server.mjs");
const { MOVES, SEED_USER } = await load("moves.mjs");
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const VIEWS = { desk: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
const DWELL = 4_000;
const staffMoves = Object.entries(MOVES).filter(([, move]) => move.group === "staff");

const shorter = (line) => line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/giu, "<id>").replace(/\d{4}-\d{2}-\d{2}[^&]*/gu, "<day>");
/** What was asked twice or more within this stretch. */
const twice = (lines) => { const n = {}; for (const line of lines.filter((l) => l.startsWith("GET"))) n[line] = (n[line] ?? 0) + 1; return Object.entries(n).filter(([, k]) => k > 1).map(([line, k]) => `${k}x ${shorter(line)}`); };

const table = {};
const note = (what, side, lines) => { (table[what] ??= {})[side] = lines.length; const again = twice(lines); if (again.length > 0) console.log(`  ${side}, ${what}: ${again.join("; ").slice(0, 600)}`); };

for (const pair of process.argv.slice(2)) {
  const [side, dist] = pair.split(/=(.*)/su);
  const server = await startServer({ dist: resolve(dist), publicDir: join(web, "public") });
  server.setNet({ rtt: 20, apiMs: 60, plantMs: 0, refuse: null });
  const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] });
  const open = async (view, address, ready) => {
    const context = await browser.newContext({ ...VIEWS[view], reducedMotion: "no-preference" });
    const page = await context.newPage(); page.setDefaultTimeout(15_000);
    await page.addInitScript((user) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user }); localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1"); }, SEED_USER);
    await page.goto(SITE + address); await stands(page, ready);
    return page;
  };
  async function stands(page, want) {
    for (const part of [want.heading, want.main]) await page.locator(part.sel).filter(part.text === undefined ? {} : { hasText: part.text }).first().waitFor({ state: "attached" });
  }
  async function press(page, view, move) {
    if (move.press.open !== undefined) { await page.locator(move.press.open).first()[view === "phone" ? "tap" : "click"](); await page.locator(move.press.sel).first().waitFor({ state: "visible" }); }
    await page.locator(move.press.sel).first()[view === "phone" ? "tap" : "click"]();
    await page.waitForFunction((path) => new RegExp(path, "u").test(location.pathname + location.search + location.hash), move.dest.path);
    await stands(page, move.dest);
  }
  for (const view of ["desk", "phone"]) {
    const seen = new Set();
    for (const [name, move] of staffMoves) {
      try {
        asked = [];
        const page = await open(view, move.start, move.ready); await sleep(DWELL);
        if (!seen.has(move.start)) { seen.add(move.start); note(`${view} opened ${name.split(">")[0]}`, side, asked); }
        asked = []; await press(page, view, move); await sleep(DWELL); note(`${view} pressed ${name}`, side, asked);
        await page.context().close();
      } catch (error) { console.log(`  ${side}, ${view} ${name}: ${String(error).split("\n")[0].slice(0, 200)}`); }
    }
    try {
      const page = await open(view, MOVES["desk>diary"].start, MOVES["desk>diary"].ready); await sleep(DWELL); asked = [];
      if (view === "desk") {
        for (const link of await page.locator("header a[href], nav a[href], .dashboard-layout-nav-item").all()) { const box = await link.boundingBox(); if (box === null) continue; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 }); await sleep(250); }
        await sleep(DWELL); note("desk crossed the header's links", side, asked);
      } else {
        const devtools = await page.context().newCDPSession(page);
        const box = await page.locator(MOVES["desk>diary"].press.sel).first().boundingBox();
        for (let n = 0; n < 10 && box !== null; n += 1) {
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
          for (let step = 1; step <= 6; step += 1) { await devtools.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + step * 25 }] }); await sleep(16); }
          await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(700);
        }
        await sleep(DWELL); note("phone scrolled from a link, ten times", side, asked);
      }
      await page.context().close();
      const walk = await open(view, MOVES["desk>dayboard"].start, MOVES["desk>dayboard"].ready); asked = [];
      for (const name of ["desk>dayboard", "dayboard>sheet", "sheet>dayboard"]) await press(walk, view, MOVES[name]);
      await sleep(DWELL); note(`${view} once round`, side, asked); await walk.context().close();
    } catch (error) { console.log(`  ${side}, ${view} crossing or round: ${String(error).split("\n")[0].slice(0, 200)}`); }
  }
  await browser.close(); await server.stop();
}
const sides = process.argv.slice(2).map((pair) => pair.split("=")[0]);
console.log(`requests to the API, ${sides.join(" -> ")}`);
for (const [what, got] of Object.entries(table)) console.log(`${what.padEnd(42)} ${sides.map((side) => String(got[side] ?? "-").padStart(4)).join(" -> ")}${sides.length === 2 && got[sides[1]] > got[sides[0]] ? "   MORE" : ""}`);
