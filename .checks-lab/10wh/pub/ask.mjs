// In which order does each browser ask for the front page's files, by the server's own list? A new browser for every visit, in turns between the documents.
//   node ask.mjs --engine=webkit --goes=5 --line=oldphone now=https://site.localhost:5660 sheet=https://site.localhost:5664 ...   (the server's list is at the port two further on)
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { TREE, RESULTS } from "../bench/home.mjs";
const list = process.argv.slice(2), args = Object.fromEntries(list.filter((a) => a.startsWith("--")).map((x) => { const [k, ...v] = x.slice(2).split("="); return [k, v.join("=")]; }));
const sites = list.filter((a) => !a.startsWith("--")).map((x) => { const at = x.indexOf("="); return [x.slice(0, at), x.slice(at + 1)]; });
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
function eyes() {
  const seen = window.__seen = { words: null, page: null, hall: null, drawn: null, hallDrawn: null };
  const look = () => {
    const now = Math.round(performance.now());
    // The frame after the one in which they first stood: by then the browser has drawn them.
    if (seen.words !== null && seen.drawn === null) seen.drawn = now;
    if (seen.hall !== null && seen.hallDrawn === null) seen.hallDrawn = now;
    const first = performance.getEntriesByName("first-contentful-paint")[0]; if (first !== undefined) seen.paint = Math.round(first.startTime);
    if (seen.words === null && [...document.querySelectorAll("h1.rooms__heroName")].some((h) => h.getBoundingClientRect().height > 0)) seen.words = now;
    if (seen.page === null && document.querySelector("#root [data-testid='rooms-home']") !== null) seen.page = now;
    if (seen.hall === null && seen.words !== null && [...document.querySelectorAll("img.rooms__heroPoster")].some((i) => i.complete && i.naturalWidth > 0)) seen.hall = now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
const got = Object.fromEntries(sites.map(([n]) => [n, []]));
for (let go = 0; go < Number(args.goes ?? 5); go += 1) for (const [name, site] of go % 2 === 0 ? sites : [...sites].reverse()) {
  const books = `http://127.0.0.1:${Number(new URL(site).port) + 2}`;
  const browser = await playwright[args.engine].launch({ headless: true, ...(args.engine === "chromium" ? { channel: "chromium" } : {}) });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, locale: "en-GB", serviceWorkers: "block", ignoreHTTPSErrors: true }), page = await context.newPage();
    await page.addInitScript(eyes); await (await fetch(`${books}/reset`)).text();
    await page.goto(`${site}/`, { waitUntil: "load", timeout: 60000 }); await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 30000 }).catch(() => undefined); await page.waitForTimeout(700);
    const html = await page.evaluate(async () => (await fetch("/index.html", { cache: "no-store" })).text()), seen = await page.evaluate(() => window.__seen), rows = (await (await fetch(`${books}/log`)).json()).filter((r) => r.what === "site");
    const from = rows.findIndex((r) => r.path === "/"), start = rows[from].at, end = rows.findIndex((r) => r.path === "/index.html"), after = rows.slice(from + 1, end < 0 ? undefined : end);
    const names = (pattern) => new Set([...html.matchAll(pattern)].map((m) => m[1])), sheets = names(/<link rel="stylesheet"[^>]*href="([^"]+)"/gu), app = names(/(?:<script type="module"[^>]* src|<link rel="modulepreload"[^>]* href)="([^"]+)"/gu);
    const own = new Set([...(/var modules = (\[[^\]]*\]), styles = (\[[^\]]*\])/u.exec(html) ?? []).slice(1).flatMap((t) => JSON.parse(t))]);
    if (sheets.size === 0 || app.size === 0 || own.size === 0) throw new Error(`the page's files are not known: ${sheets.size} sheets, ${app.size} of the app, ${own.size} of its own in ${html.length} letters`);
    writeFileSync(`${RESULTS}/built-${name}.html`, html);
    const kind = (p) => sheets.has(p) ? "sheet" : app.has(p) ? "app" : own.has(p) ? "page" : p.includes("/ladder/grand-hall-room") ? "photo" : p.endsWith(".woff2") ? "font" : "other";
    const files = after.map((r) => ({ kind: kind(r.path), at: r.at - start, path: r.path, status: r.status })), twice = Object.entries(Object.groupBy(files, (f) => f.path)).filter(([p, l]) => l.length > 1 && kind(p) !== "other").map(([p, l]) => `${p.split("/").pop()} ${l.length}x`);
    await page.goto(`${site}/`, { waitUntil: "load", timeout: 60000 }); await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hallDrawn !== null, undefined, { timeout: 30000 }).catch(() => undefined); await page.waitForTimeout(300);
    const again = await page.evaluate(() => window.__seen);
    console.log(`PAINT | ${args.engine} ${args.line} | ${name} | go ${go + 1} | first ${JSON.stringify(seen)} | again ${JSON.stringify(again)}`);
    got[name].push({ files, seen, twice, again });
  } catch (error) { got[name].push({ failed: String(error).slice(0, 200) }); }
  await browser.close();
}
writeFileSync(`${RESULTS}/ask-${args.engine}-${args.line}.json`, JSON.stringify(got));
const told = ["sheet", "app", "page", "photo"];
for (const [name, all] of Object.entries(got)) {
  const rows = all.filter((r) => r.failed === undefined); for (const r of all) if (r.failed !== undefined) console.log(`ask | ${args.engine} ${args.line} ${name} FAILED ${r.failed}`);
  if (rows.length === 0) continue;
  // One letter for each file in the order the server heard of it: s sheet, a app, p the page's own, H the hall's photograph, f a typeface.
  const letters = rows.map((r) => r.files.map((f) => ({ sheet: "s", app: "a", page: "p", photo: "H", font: "f", other: "" })[f.kind]).join("").replace(/(.)\1+/gu, (run, c) => `${c}${run.length}`));
  const at = told.map((k) => { const first = rows.map((r) => r.files.find((f) => f.kind === k)?.at ?? NaN), last = rows.map((r) => r.files.filter((f) => f.kind === k).at(-1)?.at ?? NaN); return `${k} ${mid(first)}${mid(last) === mid(first) ? "" : `..${mid(last)}`}`; }).join(", ");
  const behind = rows.filter((r) => { const at = (k) => r.files.flatMap((f, i) => f.kind === k ? [i] : []); return at("sheet")[0] < at("app")[0] && Math.max(...at("sheet"), ...at("app"), ...at("page")) < at("photo")[0]; }).length;
  console.log(`ask | ${args.engine} ${args.line} ${name} n${rows.length} | a sheet first, the photograph behind the sheets, the app and the page's own: ${behind} of ${rows.length} | order ${[...new Set(letters)].join("  ")} | ms after the page: ${at} | twice: ${[...new Set(rows.flatMap((r) => r.twice))].join(", ") || "nothing"} | words ${mid(rows.map((r) => r.seen.words))} [${rows.map((r) => r.seen.words).join(" ")}], page ${mid(rows.map((r) => r.seen.page))} [${rows.map((r) => r.seen.page).join(" ")}], photograph ${mid(rows.map((r) => r.seen.hall))} [${rows.map((r) => r.seen.hall).join(" ")}]`);
}
for (const visit of ["seen", "again"]) for (const [name, all] of Object.entries(got)) {
  const rows = all.filter((r) => r[visit] !== undefined), of = (k) => { const l = rows.map((r) => r[visit][k]).filter((n) => typeof n === "number"); return l.length === 0 ? "-" : `${mid(l)} (${Math.min(...l)} to ${Math.max(...l)})`; };
  console.log(`PAINTS | ${args.engine} ${args.line} | ${visit === "seen" ? "first visit" : "second visit"} | ${name} n${rows.length} | first paint ${of("paint")} | words stand ${of("words")}, next frame ${of("drawn")} | photograph there ${of("hall")}, next frame ${of("hallDrawn")} | the page ${of("page")}`);
}
