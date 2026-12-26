// One file of the page is held back for five seconds: when is the hall's photograph asked for, when does it stand, and when do the words?
//   node held.mjs --name=after-1 --site=https://site.localhost:5760 --what="its script" --hold=<file>[&<file>] --goes=6
import { createRequire } from "node:module";
import { appendFileSync } from "node:fs";
import { TREE, RESULTS } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { firefox } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const books = `http://127.0.0.1:${Number(new URL(args.site).port) + 2}`, tell = async (what) => (await fetch(`${books}/${what}`)).text();
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)], sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
function eyes() {
  const seen = window.__seen = { words: null, hall: null, page: null };
  const look = () => {
    const now = Math.round(performance.now());
    if (seen.words === null && [...document.querySelectorAll("h1.rooms__heroName")].some((h) => h.getBoundingClientRect().height > 0)) seen.words = now;
    if (seen.hall === null && [...document.querySelectorAll("img.rooms__heroPoster")].some((i) => i.getBoundingClientRect().height > 0 && i.complete && i.naturalWidth > 0)) seen.hall = now;
    if (seen.page === null && document.querySelector("#root [data-testid='rooms-home']") !== null) seen.page = now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
const rows = [], browser = await firefox.launch({ headless: true });
for (let go = 1; go <= Number(args.goes); go += 1) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", serviceWorkers: "block", ignoreHTTPSErrors: true }), page = await context.newPage(); await page.addInitScript(eyes);
  await tell("reset"); await tell(`hold?${args.hold}`); await page.goto(`${args.site}/`, { waitUntil: "commit" });
  await sleep(5000); const early = JSON.parse(await tell("log")), let_go = Number(await tell("go"));
  await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 20_000 }); await sleep(300);
  const seen = await page.evaluate(() => window.__seen), log = JSON.parse(await tell("log")), start = log.find((r) => r.path === "/").at, hall = log.filter((r) => r.path.includes("/ladder/grand-hall-room"));
  const held = args.hold.split("&").map((h) => log.find((r) => r.path.includes(h))?.at - start);
  rows.push({ ...seen, asked: hall[0].at - start, handed: hall[0].done - start, times: hall.length, letGo: let_go - start, held, before: early.some((r) => r.path.includes("/ladder/grand-hall-room")), speaks: [...new Set(log.map((r) => r.speaks))].join("+") });
  await context.close();
}
await browser.close(); appendFileSync(`${RESULTS}/held.jsonl`, `${JSON.stringify({ name: args.name, what: args.what, rows })}\n`);
const all = (k) => `${mid(rows.map((r) => r[k]))} [${rows.map((r) => r[k]).join(" ")}]`;
console.log(`HELD | ${args.name} | ${args.what} held for 5 s | speaks HTTP/${[...new Set(rows.map((r) => r.speaks))].join(", ")} | the photograph was asked for while it was held in ${rows.filter((r) => r.before).length} of ${rows.length} | ms after the page was asked for: held file asked ${rows[0].held.join(",")}, let go ${mid(rows.map((r) => r.letGo))}, photograph asked ${all("asked")} | in the window: words ${all("words")}, photograph ${all("hall")}, page ${all("page")} | asked for ${[...new Set(rows.map((r) => r.times))].join(" or ")} time(s)`);
