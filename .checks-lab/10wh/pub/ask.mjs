// In which order does each browser ask for the front page's files, by the server's own list? A new browser for every visit, in turns between the documents.
//   node ask.mjs --engine=webkit --goes=5 --line=oldphone now=https://site.localhost:5660 sheet=https://site.localhost:5664 ...   (the server's list is at the port two further on)
// Every time is counted by the machine's own clock from the moment the visit is begun, not by the page's own, which may begin late.
//     --size=desk  a computer's window, not a phone's;   --cpu=6  a processor that many times slower (Chrome's engine alone can do that)
//     --trusted=yes  Chrome takes the test server's certificate as good, as a visitor's Chrome takes the live site's or an office proxy's. Without it the tool only passes over the fault, and Chrome makes every connection twice.
//     --visits=2   each go is a browser with a folder of its own, as somebody's own browser is; once the first visit has fallen silent it is shut, and "/" is opened a second time in a new tab.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME, TREE, RESULTS } from "../bench/home.mjs";
const list = process.argv.slice(2), args = Object.fromEntries(list.filter((a) => a.startsWith("--")).map((x) => { const [k, ...v] = x.slice(2).split("="); return [k, v.join("=")]; }));
const sites = list.filter((a) => !a.startsWith("--")).map((x) => { const at = x.indexOf("="); return [x.slice(0, at), x.slice(at + 1)]; });
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
function eyes() {
  const seen = window.__seen = { words: null, page: null, hall: null, origin: performance.timeOrigin };
  const look = () => {
    const now = Date.now();
    if (seen.words === null && [...document.querySelectorAll("h1.rooms__heroName")].some((h) => h.getBoundingClientRect().height > 0)) seen.words = now;
    if (seen.page === null && document.querySelector("#root [data-testid='rooms-home']") !== null) seen.page = now;
    if (seen.hall === null && seen.words !== null && [...document.querySelectorAll("img.rooms__heroPoster")].some((i) => i.complete && i.naturalWidth > 0)) seen.hall = now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
/** The page's times as milliseconds after the visit was begun. "origin": when its own clock began. */
const since = (begun, seen) => Object.fromEntries(Object.entries(seen).map(([k, at]) => [k, at === null ? null : Math.round(at - begun)]));
/** The same visitor once more: a new tab, when nothing has been asked for during a second and a half. What the browser fetches anew stands in the server's list. */
async function secondVisit(context, first, site, books) {
  const count = async () => JSON.parse(await (await fetch(`${books}/log`)).text()).length;
  for (let was = -1, tries = 0; tries < 20; tries += 1) { const is = await count(); if (is === was) break; was = is; await first.waitForTimeout(1500); }
  const page = await context.newPage(); await first.close(); await page.addInitScript(eyes); await (await fetch(`${books}/reset`)).text(); await page.waitForTimeout(500); const begun = Date.now();
  await page.goto(`${site}/`, { waitUntil: "load", timeout: 60000 }); await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 30000 }); await page.waitForTimeout(700);
  const seen = since(begun, await page.evaluate(() => window.__seen)), rows = (await (await fetch(`${books}/log`)).json()).filter((r) => r.what === "site");
  return { seen, asked: rows.map((r) => [r.path, r.status]) };
}
/** Every go begins with another of them, and every second go runs backwards, so that none always comes first or last. */
const turn = (go) => { const by = sites.map((_, i) => sites[(i + go) % sites.length]); return go % 2 === 0 ? by : by.reverse(); };
const got = Object.fromEntries(sites.map(([n]) => [n, []]));
for (let go = 0; go < Number(args.goes ?? 5); go += 1) for (const [name, site] of turn(go)) {
  const books = `http://127.0.0.1:${Number(new URL(site).port) + 2}`;
  const launch = { headless: true, ...(args.engine === "chromium" ? { channel: "chromium" } : {}) }, look = { ...(args.size === "desk" ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }), locale: "en-GB", serviceWorkers: "block", ignoreHTTPSErrors: args.trusted !== "yes" }; if (args.trusted === "yes") launch.args = [`--ignore-certificate-errors-spki-list=${readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8")}`];
  const visitor = args.visits === "2", lasting = visitor || args.trusted === "yes", own_folder = lasting ? mkdtempSync(join(tmpdir(), "visitor-")) : null, browser = lasting ? await playwright[args.engine].launchPersistentContext(own_folder, { ...launch, ...look }) : await playwright[args.engine].launch(launch);
  try {
    const context = lasting ? browser : await browser.newContext(look), page = await context.newPage();
    if (Number(args.cpu ?? 1) > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(args.cpu) });
    await page.addInitScript(eyes); await page.waitForTimeout(500); await (await fetch(`${books}/reset`)).text(); const begun = Date.now();
    await page.goto(`${site}/`, { waitUntil: "load", timeout: 60000 }); await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 30000 }).catch(() => undefined); await page.waitForTimeout(700);
    const html = await page.evaluate(async () => (await fetch("/index.html", { cache: "no-store" })).text()), seen = since(begun, await page.evaluate(() => window.__seen)), rows = (await (await fetch(`${books}/log`)).json()).filter((r) => r.what === "site");
    const from = rows.findIndex((r) => r.path === "/"), start = rows[from].at, end = rows.findIndex((r) => r.path === "/index.html"), after = rows.slice(from + 1, end < 0 ? undefined : end);
    const names = (pattern) => new Set([...html.matchAll(pattern)].map((m) => m[1])), sheets = names(/<link rel="stylesheet"[^>]*href="([^"]+)"/gu), app = names(/(?:<script type="module"[^>]* src|<link rel="modulepreload"[^>]* href)="([^"]+)"/gu);
    const own = new Set([...(/var modules = (\[[^\]]*\]), styles = (\[[^\]]*\])/u.exec(html) ?? []).slice(1).flatMap((t) => JSON.parse(t))]);
    if (sheets.size === 0 || app.size === 0 || own.size === 0) throw new Error(`the page's files are not known: ${sheets.size} sheets, ${app.size} of the app, ${own.size} of its own in ${html.length} letters`);
    writeFileSync(`${RESULTS}/built-${name}.html`, html);
    const kind = (p) => sheets.has(p) ? "sheet" : app.has(p) ? "app" : own.has(p) ? "page" : p.includes("/ladder/grand-hall-room") ? "photo" : p.endsWith(".woff2") ? "font" : "other";
    const files = after.map((r) => ({ kind: kind(r.path), at: r.at - start, path: r.path, status: r.status })), twice = Object.entries(Object.groupBy(files, (f) => f.path)).filter(([p, l]) => l.length > 1 && kind(p) !== "other").map(([p, l]) => `${p.split("/").pop()} ${l.length}x`);
    seen.server = Math.round(rows[from].wall - begun); got[name].push({ files, seen, twice, speaks: rows[from].speaks, ...(visitor ? { again: await secondVisit(context, page, site, books) } : {}) });
  } catch (error) { got[name].push({ failed: String(error).slice(0, 200) }); }
  await browser.close(); if (own_folder !== null) rmSync(own_folder, { recursive: true, force: true });
}
writeFileSync(`${RESULTS}/ask-${args.engine}-${args.line}${args.as ?? ""}.json`, JSON.stringify(got));
const told = ["sheet", "app", "page", "photo"];
for (const [name, all] of Object.entries(got)) {
  const rows = all.filter((r) => r.failed === undefined); for (const r of all) if (r.failed !== undefined) console.log(`ask | ${args.engine} ${args.line} ${name} FAILED ${r.failed}`);
  if (rows.length === 0) continue;
  // One letter for each file in the order the server heard of it: s sheet, a app, p the page's own, H the hall's photograph, f a typeface.
  const letters = rows.map((r) => r.files.map((f) => ({ sheet: "s", app: "a", page: "p", photo: "H", font: "f", other: "" })[f.kind]).join("").replace(/(.)\1+/gu, (run, c) => `${c}${run.length}`));
  const at = told.map((k) => { const first = rows.map((r) => r.files.find((f) => f.kind === k)?.at ?? NaN), last = rows.map((r) => r.files.filter((f) => f.kind === k).at(-1)?.at ?? NaN); return `${k} ${mid(first)}${mid(last) === mid(first) ? "" : `..${mid(last)}`}`; }).join(", ");
  const behind = rows.filter((r) => { const at = (k) => r.files.flatMap((f, i) => f.kind === k ? [i] : []); return at("sheet")[0] < at("app")[0] && Math.max(...at("sheet"), ...at("app"), ...at("page")) < at("photo")[0]; }).length;
  console.log(`ask | ${args.engine} ${args.line} ${name} n${rows.length} | a sheet first, the photograph behind the sheets, the app and the page's own: ${behind} of ${rows.length} | order ${[...new Set(letters)].join("  ")} | ms after the page: ${at} | twice: ${[...new Set(rows.flatMap((r) => r.twice))].join(", ") || "nothing"} | words ${mid(rows.map((r) => r.seen.words))} [${rows.map((r) => r.seen.words).join(" ")}], page ${mid(rows.map((r) => r.seen.page))} [${rows.map((r) => r.seen.page).join(" ")}], photograph ${mid(rows.map((r) => r.seen.hall))} [${rows.map((r) => r.seen.hall).join(" ")}] | the page's own clock begins at ${mid(rows.map((r) => r.seen.origin))} [${rows.map((r) => r.seen.origin).join(" ")}], the server is asked for the document at ${mid(rows.map((r) => r.seen.server))} [${rows.map((r) => r.seen.server).join(" ")}]${rows[0].speaks === undefined ? "" : `, HTTP/${[...new Set(rows.map((r) => r.speaks))].join("+")}`}`);
}
if (args.visits === "2") for (const [name, all] of Object.entries(got)) {
  const rows = all.filter((r) => r.failed === undefined).map((r) => r.again); if (rows.length === 0) continue;
  const show = (k) => `${mid(rows.map((r) => r.seen[k]))} [${rows.map((r) => r.seen[k]).join(" ")}]`;
  console.log(`ask | ${args.engine} ${args.line} ${name} SECOND VISIT n${rows.length} | words ${show("words")}, page ${show("page")}, photograph ${show("hall")} | the page's own clock begins at ${show("origin")} | asked for again: ${rows.map((r) => r.asked.length).join(" ")} files, ${[...new Set(rows.flatMap((r) => r.asked.map(([p, st]) => `${p.split("/").pop() || "/"} ${st}`)))].slice(0, 12).join(", ")}`);
}
// Each against the other, go by go. "%": the middle of the differences, of the first one's own middle.
const good = (r) => r !== undefined && r.failed === undefined;
for (const [one, other] of [["before", "after"], ["after", "urgent"], ["before", "urgent"]]) if (got[one] !== undefined && got[other] !== undefined) for (const what of ["words", "page", "hall"]) {
  const both = got[one].map((b, i) => [b, got[other][i]]).filter(([b, a]) => good(b) && good(a)), apart = both.map(([b, a]) => a.seen[what] - b.seen[what]), was = mid(both.map(([b]) => b.seen[what]));
  console.log(`pair | ${args.engine} ${args.line}${args.as ?? ""} | ${{ words: "the words", page: "can be used", hall: "the photograph" }[what]} | ${other} less ${one}: middle ${mid(apart)} ms = ${(mid(apart) / was * 100).toFixed(1)} % of ${was}, later in ${apart.filter((d) => d > 0).length} of ${apart.length} [${apart.join(" ")}]`);
}
