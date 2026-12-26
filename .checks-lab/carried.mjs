// T-1080: what the planner's files cost a phone's line before anybody has asked for the planner, whatever somebody does meanwhile: how many
// KB of them came over it, how many of those for nothing, and how much of them came beside a page that had been pressed for.
// Counted by the browser's own account of what it received, so that a file from its own store does not count.
//   node carried.mjs <folder with the builds before/ and after/> <folder for carried.json>          (inside the narrow network)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { MOVES } from "./moves.mjs";
import { SITE, startServer } from "./server.mjs";

const [dist, out] = process.argv.slice(2).map((folder) => resolve(folder));
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const phone = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36",
};
const kb = (bytes) => Math.round(bytes / 1_000);
const results = {};

for (const build of ["before", "after"]) {
  const lists = /var modules = (\[[^\]]*\]), styles = (\[[^\]]*\])(?:, prefetched = false)?;\s+var relList/u.exec(readFileSync(join(dist, build, "index.html"), "utf8"));
  if (lists === null) throw new Error(`${build}: the page has no list of the planner's files`);
  const all = new Set([...JSON.parse(lists[1]), ...JSON.parse(lists[2])]);
  const server = await startServer({ dist: join(dist, build), publicDir: resolve("public") });
  server.setNet({ rtt: 0, apiMs: 60, plantMs: 0, refuse: null });
  const browser = await chromium.launch({
    channel: "chromium",
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`],
  });
  let planner = all;

  async function visit(name, act, { silent = false } = {}) {
    const context = await browser.newContext(phone);
    const page = await context.newPage();
    const asked = new Map(), threw = [];
    page.on("pageerror", (error) => { threw.push(String(error).slice(0, 160)); });
    const devtools = await context.newCDPSession(page);
    devtools.on("Network.requestWillBeSent", ({ requestId, request }) => {
      const path = new URL(request.url).pathname;
      if (request.url.startsWith(SITE) && planner.has(path)) asked.set(requestId, { path, at: Date.now(), parts: [], ended: null });
    });
    devtools.on("Network.dataReceived", ({ requestId, encodedDataLength }) => { asked.get(requestId)?.parts.push([Date.now(), encodedDataLength]); });
    devtools.on("Network.loadingFinished", ({ requestId }) => { const one = asked.get(requestId); if (one !== undefined) one.ended = "whole"; });
    devtools.on("Network.loadingFailed", ({ requestId, canceled }) => { const one = asked.get(requestId); if (one !== undefined) one.ended = canceled === true ? "called off" : "failed"; });
    await devtools.send("Network.enable");
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    if (silent) await page.addInitScript(() => {
      for (const name of ["__vvPlannerPrefetch", "__vvPlannerPrefetchStop"]) Object.defineProperty(window, name, { get: () => undefined, set: () => undefined });
    });
    const got = { threw };
    // Never a locator or a wait of Playwright's: they leave listeners on the page for which Chrome holds its timers back while a finger is down.
    const until = async (what, ms) => { const end = Date.now() + ms; while (!await what()) { if (Date.now() > end) return false; await sleep(20); } return true; };
    /** The page that a move opens stands there to be used, its photograph too. */
    const there = async ({ path, heading, main }) => {
      const stands = () => page.evaluate(([address, title, body]) => {
        const seen = ({ sel, text, loaded }) => [...document.querySelectorAll(sel)].some((el) => (text === undefined || el.textContent.includes(text))
          && el.getBoundingClientRect().height > 0 && (loaded !== true || (el.complete && el.naturalWidth > 0)));
        return (address === undefined || new RegExp(address, "u").test(location.pathname + location.search)) && seen(title) && seen(body);
      }, [path, heading, main]).catch(() => false);
      if (!await until(stands, 40_000)) throw new Error("the page never stood there");
    };
    const press = async (move) => {
      const at = await page.evaluate((want) => {
        const link = [...document.querySelectorAll(want.sel)].find((el) => el.getBoundingClientRect().width > 0 && (want.text === undefined || el.textContent.includes(want.text)));
        link.scrollIntoView({ block: "center", behavior: "instant" });
        const { x, y, width, height } = link.getBoundingClientRect(); return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
      }, MOVES[move].press);
      await sleep(50);
      await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await sleep(60);
      await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const wholes = () => new Set([...asked.values()].filter(({ ended }) => ended === "whole").map(({ path }) => path));
    const tools = {
      page, there, press,
      begun: async () => { if (!await until(() => asked.size >= 6, 30_000)) throw new Error("the planner's files never began"); },
      everyFile: () => until(() => wholes().size === planner.size, 45_000),
    };
    let beside = null;
    try {
      await page.goto(`${SITE}/`, { waitUntil: "commit", timeout: 40_000 });
      await there(MOVES["home>about"].ready);
      beside = (await act(tools)) ?? null;
      await sleep(1_500);
    } catch (error) { got.wrong = String(error).split("\n")[0].slice(0, 220); }
    const requests = [...asked.values()];
    const bytes = (parts) => parts.reduce((sum, [, n]) => sum + n, 0);
    const useful = new Map(); for (const one of requests) if (one.ended === "whole") useful.set(one.path, Math.max(useful.get(one.path) ?? 0, bytes(one.parts)));
    const carried = bytes(requests.flatMap(({ parts }) => parts)), kept = [...useful.values()].reduce((sum, n) => sum + n, 0);
    Object.assign(got, {
      files: useful.size, of: planner.size, requests: requests.length, calledOff: requests.filter(({ ended }) => ended === "called off").length,
      failed: requests.filter(({ ended }) => ended === "failed").length, carriedKb: kb(carried), forNothingKb: kb(carried - kept),
    });
    if (beside !== null) {
      const [from, to] = beside;
      got.waitedMs = to - from;
      got.besideKb = kb(bytes(requests.flatMap(({ parts }) => parts.filter(([at]) => at >= from && at <= to))));
      got.begunBeside = requests.filter(({ at }) => at > from + 90 && at < to).length;
    }
    results[`${build}: ${name}`] = got;
    console.log(`${build.padEnd(6)} | ${name.padEnd(34)}| ${String(got.files)} of ${String(got.of)} files, ${String(got.carriedKb)} KB carried, ${String(got.forNothingKb)} KB for nothing, ${String(got.calledOff)} called off, ${String(got.failed)} failed`
      + `${beside === null ? "" : `; the page came after ${String(got.waitedMs)} ms with ${String(got.besideKb)} KB of them beside it, ${String(got.begunBeside)} begun meanwhile`}${got.wrong === undefined ? "" : `; WENT WRONG: ${got.wrong}`}${threw.length === 0 ? "" : `; threw ${threw[0]}`}`);
    await context.close();
    return requests;
  }
  const about = async ({ press, there }) => { const from = Date.now(); await press("home>about"); await there(MOVES["home>about"].dest); return [from, Date.now()]; };

  // What the front page and the about page need themselves is no file of the planner's alone.
  const shared = new Set((await visit("nothing fetched ahead", about, { silent: true })).map(({ path }) => path));
  planner = new Set([...all].filter((path) => !shared.has(path)));
  await visit("left alone", async ({ everyFile }) => { await everyFile(); });
  await visit("About, pressed while they come", async (tools) => { await tools.begun(); const span = await about(tools); await tools.everyFile(); return span; });
  await visit("About, 1.5 s after the page stood", async (tools) => { await sleep(1_500); const span = await about(tools); await tools.everyFile(); return span; });
  await visit("Plan, pressed while they come", async (tools) => { await tools.begun(); await tools.press("home>plan"); for (const end = Date.now() + 40_000; !/\/plan/u.test(tools.page.url());) { if (Date.now() > end) throw new Error("the planner's page never came"); await sleep(20); } await tools.everyFile(); });
  await browser.close(); await server.stop().catch(() => undefined);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "carried.json"), JSON.stringify(results, null, 1));
