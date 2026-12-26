// At "/" itself: how often is the hall's photograph asked for, when (the server's own clock, from the page's request on), and for how many frames does the first screen stand without it? Goes in turns between the builds.
//   node moment.mjs --engine=firefox --goes=9 before=http://localhost:5703 after=http://localhost:5700 names=http://localhost:5701
import { createRequire } from "node:module";
import { TREE } from "../bench/home.mjs";
const list = process.argv.slice(2), args = Object.fromEntries(list.filter((a) => a.startsWith("--")).map((one) => { const [k, ...v] = one.slice(2).split("="); return [k, v.join("=")]; }));
const sites = list.filter((a) => !a.startsWith("--")).map((one) => { const at = one.indexOf("="); return [one.slice(0, at), one.slice(at + 1)]; });
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const browser = await playwright[args.engine].launch({ headless: true, ...(args.engine === "chromium" ? { channel: "chromium" } : {}) });
const LOOKS = { phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }, desk: { viewport: { width: 1440, height: 900 } } };
function eyes() {
  const seen = window.__bare = { screen: 0, bare: 0, words: null, hall: null };
  const look = () => {
    const names = [...document.querySelectorAll("h1.rooms__heroName")].filter((h) => h.getBoundingClientRect().height > 0), halls = [...document.querySelectorAll("img.rooms__heroPoster")].filter((i) => i.complete && i.naturalWidth > 0);
    if (names.length > 0) { seen.screen += 1; seen.words ??= performance.now(); if (halls.length === 0) seen.bare += 1; else seen.hall ??= performance.now(); }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)], goes = Number(args.goes ?? 9);
for (const [size, look] of Object.entries(LOOKS)) {
  const got = Object.fromEntries(sites.map(([n]) => [n, []]));
  for (let go = 0; go < goes; go += 1) for (const [name, site] of go % 2 === 0 ? sites : [...sites].reverse()) {
    const context = await browser.newContext({ ...look, locale: "en-GB", serviceWorkers: "block" }), page = await context.newPage(); await page.addInitScript(eyes);
    await (await fetch(`${site}/__when`)).text();
    await page.goto(`${site}/`, { waitUntil: "load" }); await page.waitForSelector("#root [data-testid='rooms-home']"); await page.waitForTimeout(500);
    const seen = await page.evaluate(() => window.__bare), all = JSON.parse(await (await fetch(`${site}/__when`)).text()), from = all.find(([p]) => p === "/")?.[1] ?? NaN;
    const hall = all.filter(([p]) => p.includes("/ladder/grand-hall-room"));
    got[name].push({ times: hall.length, at: Math.round((hall[0]?.[1] ?? NaN) - from), bare: seen.bare, wait: seen.hall === null ? NaN : Math.round(seen.hall - seen.words) });
    await context.close();
  }
  for (const [name, rows] of Object.entries(got)) console.log(`moment | ${args.engine} ${size} ${name} n${rows.length} | photograph asked for ${[...new Set(rows.map((r) => r.times))].join(" or ")} time(s) | ms after the page's own request: middle ${mid(rows.map((r) => r.at))} [${rows.map((r) => r.at).join(" ")}] | frames with the words and no photograph: middle ${mid(rows.map((r) => r.bare))} [${rows.map((r) => r.bare).join(" ")}] | ms from words to photograph: middle ${mid(rows.map((r) => r.wait))} [${rows.map((r) => r.wait).join(" ")}]`);
}
await browser.close();
