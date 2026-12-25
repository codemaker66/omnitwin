// How long a person waits when the line dies without a word: a page being opened, a press after a pause, and answers that begin and stop, never come or come late.
// Today's version and the trial mends (a = one tiny question after eleven seconds, b = the reading ends after 35 s, d = the reading asked once more after eleven seconds) turn about, all on one machine at the same time.
//   node waits.mjs --api=<port> --db=<its database> --slow=<port of a second API> --slowdb=<its database> --until=<seconds from now> [--only=read,press,...] [--goes=2] [--width=20]
import { PAGES, VENUE, args, builds, clock, db, go as press, keep, known, open, pathOf, people, pool, row, s1, sleep, start, until, wait } from "./drive.mjs";
import { HOME } from "./bench/home.mjs";
const API = Number(args.api); const only = (args.only ?? "read,press,odd,well,slow").split(","); const VARIANTS = (args.variants ?? "today,a,b,ab,abd").split(","); const goes = Number(args.goes ?? 2);
const chrome = await start(); await until(`${HOME}/ready`);
const build = builds(); const main = db(args.db); const someone = await people(main); const ids = await known(main); await chrome.settled();
console.log(`${clock()} s: begun, browser ${chrome.browser.version()}`);
const stop = performance.now() + Number(args.until ?? 900) * 1000; const rows = [];
const say = (r) => {
  rows.push(r); keep("waits", rows);
  console.log(`${r.part} | ${r.page} | ${r.line ?? ""} | ${r.variant} | go ${String(r.go ?? 1)} | content ${r.notMet ? "THE FAULT NEVER CAME" : r.content === null ? "NOT within the time" : `${s1(r.content)} s`} | offered ${r.offered.slice(0, 2).map(([t, w]) => `${s1(t)} s "${w}"`).join(", ") || "-"} | pressed ${r.presses.map((p) => s1(p.at)).join(", ") || "-"} | lines ${JSON.stringify(r.lines ?? {})} | tiny ${String(r.tiny)} | twice ${JSON.stringify(r.twice)} | refused ${String(r.refused)}`);
};
const LINES = { N: 0, L: 15_000 };
const all = [];
const job = (f) => { all.push(async () => { if (performance.now() > stop) { console.log("no time left for one try"); return null; } return f(); }); };

for (let go = 1; go <= goes; go += 1) for (const line of go === 1 ? ["N", "L"] : ["N"]) for (const name of (args.pages ?? Object.keys(PAGES).join(",")).split(",")) {
  const p = PAGES[name];
  if (only.includes("read")) for (const variant of VARIANTS) job(async () => {
    const t = await open({ ...chrome, build, api: API, who: someone(), variant, path: pathOf(name, ids), there: p.there, fault: { on: (m, path, times) => m === "GET" && times === 1 && p.main(path), act: "die on arrival", gap: LINES[line] } });
    try { say(row(t, await wait(t), { part: "read", page: name, line, variant, go })); } finally { await t.close(); }
  });
}
const PRESSES = { "enquiries to diary": ["enquiries", "diary", "Diary"], "enquiries to pipeline": ["enquiries", "pipeline", "Pipeline"], "day board to rota": ["dayboard", "rota", "Rota"] };
if (only.includes("press")) for (const line of ["N", "L"]) for (const [name, [from, to, label]] of Object.entries(PRESSES)) for (const variant of VARIANTS) job(async () => {
  const t = await open({ ...chrome, build, api: API, who: someone(), variant, path: pathOf(from, ids), there: PAGES[from].there });
  try {
    await t.page.waitForFunction(() => window.__watch.thereAt !== null, null, { timeout: 60_000 }); await sleep(line === "N" ? 20_000 : 37_000); t.w.die(LINES[line]); await sleep(line === "N" ? 20_000 : 3_000);
    await t.page.evaluate((s) => { window.__watch.there = s; window.__watch.thereAt = null; window.__watch.says.length = 0; window.__watch.again.length = 0; }, to === "rota" ? ".rota-person" : PAGES[to].there);
    t.w.faulted = performance.now(); await press(t.page, label);
    say(row(t, await wait(t), { part: "press", page: name, line, variant }));
  } finally { await t.close(); }
});
// The answer begins and stops as the line dies; it begins and stops though the line is well; it never comes though the line is well.
if (only.includes("odd")) for (const act of ["half, then the line dies", "half, then silence", "never answered"]) for (const name of ["rooms", "enquiries"]) for (const variant of VARIANTS) job(async () => {
  const p = PAGES[name]; const t = await open({ ...chrome, build, api: API, who: someone(), variant, path: pathOf(name, ids), there: p.there, fault: { on: (m, path, times) => m === "GET" && times === 1 && p.main(path), act, gap: 0 } });
  try { say(row(t, await wait(t), { part: "odd", page: name, line: act, variant })); } finally { await t.close(); }
});
// All is well: half a minute on each page.
if (only.includes("well")) for (const name of Object.keys(PAGES)) for (const variant of VARIANTS) job(async () => {
  const t = await open({ ...chrome, build, api: API, who: someone(), variant, path: pathOf(name, ids), there: PAGES[name].there }); const from = performance.now();
  try { await sleep(30_000); t.w.faulted = from; const seen = await t.watch(); say(row(t, { ...seen, presses: [] }, { part: "well", page: name, line: "nothing wrong", variant })); } finally { await t.close(); }
});
/** An answer that is really late: another connection holds the venue's table, so the API itself waits for it. */
async function late(seconds) {
  const pool = db(args.slowdb); const lock = await pool.connect(); const who = await people(pool); const p = PAGES.rooms;
  await lock.query("begin"); await lock.query("lock table venues in access exclusive mode");
  const tries = await Promise.all(VARIANTS.map(async (variant) => { return { variant, t: await open({ ...chrome, build, api: Number(args.slow), who: who(), variant, path: p.path, there: p.there, fault: { on: (m, path, times, w) => { if (m === "GET" && times === 1 && p.main(path)) w.faulted = performance.now(); return false; } } }) }; }));
  const waits = tries.map(({ variant, t }) => wait(t, 90_000).then((seen) => { say(row(t, seen, { part: "slow", page: "rooms", line: `the API is held up for ${String(seconds)} s`, variant })); }));
  for (let n = 0; n < 300 && tries.some(({ t }) => t.w.faulted === null); n += 1) await sleep(100);
  await sleep(seconds * 1000); await lock.query("commit"); lock.release(); console.log(`${clock()} s: the table is free again after ${String(seconds)} s`);
  await Promise.all(waits);
  for (const { variant, t } of tries) { for (const r of t.w.asked().filter((x) => p.main(x.asks.slice(4)) || x.asks === "GET /health/live")) console.log(`    ${variant}: ${r.asks.replaceAll(VENUE, "<venue>")} time ${String(r.times)}: ${String(r.status)} after ${String(r.ms)} ms ${r.why ?? ""}`); await t.close(); }
  await pool.end();
}
const slow = only.includes("slow") ? (async () => { try { await late(25); await late(40); } catch (e) { console.log(`slow WENT WRONG ${e.message}`); } })() : null;
await pool(all, Number(args.width ?? 20)); await slow;
console.log(`all done after ${clock()} s`); await main.end(); await chrome.browser.close(); process.exit(0);
