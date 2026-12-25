// The same few tries on a line whose packets are really dropped (so that the system behind the browser repeats them and may give up by itself), in other browsers, and how long the heaviest readings take.
//   node more.mjs --do=dropped|others|heavy --api=<port> --db=<its database> --label=<words>
import { PAGES, args, builds, clock, db, keep, known, open, pathOf, people, pool, row, s1, sleep, start, until, wait } from "./drive.mjs";
import { HOME } from "./bench/home.mjs";
await until(`${HOME}/ready`); const build = builds(); const main = db(args.db); const someone = await people(main); const ids = await known(main); const rows = [];
const say = (engine, r) => { rows.push(r); keep(`more-${args.do}-${(args.label ?? "").replace(/\W+/gu, "-")}`, rows);
  console.log(`${args.do} ${args.label ?? ""} | ${engine} | ${r.page} | ${r.variant} | content ${r.notMet ? "THE FAULT NEVER CAME" : r.content === null ? "NOT within the time" : `${s1(r.content)} s`} | offered ${r.offered.slice(0, 2).map(([t, w]) => `${s1(t)} s "${w}"`).join(", ") || "-"} | pressed ${r.presses.map((p) => s1(p.at)).join(", ") || "-"} | tiny ${String(r.tiny)} | twice ${JSON.stringify(r.twice)} | closed by the browser at ${r.log.filter((x) => x.line === "closed by the browser" && x.dead).slice(0, 3).map((x) => `${x.to} ${s1(x.at)}`).join(", ") || "-"}`); };
const tries = (one, how, pages, variants, limit) => pages.flatMap((name) => variants.map((variant) => async () => {
  const p = PAGES[name]; const t = await open({ ...one, build, api: Number(args.api), who: someone(), variant, path: pathOf(name, ids), there: p.there, fault: { on: (m, path, times) => m === "GET" && times === 1 && p.main(path), act: "die on arrival", gap: 0, how } });
  try { say(one.name, row(t, await wait(t, limit), { page: name, variant })); } finally { await t.close(); }
}));
if (args.do === "dropped") { const c = await start(); await c.settled(); await pool(tries(c, "dropped", ["rooms", "dayboard", "diary", "enquiries"], ["today", "a", "abd"], 150_000), 12); await c.browser.close(); }
if (args.do === "others") for (const name of ["firefox", "webkit"]) { try { const one = await start(name); console.log(`${name} ${one.browser.version()}`); await pool(tries(one, "silent", ["rooms", "dayboard"], ["today", "a", "abd"], 110_000), 6); await one.browser.close(); } catch (e) { console.log(`${name} WENT WRONG ${e.message.split("\n")[0]}`); } }
if (args.do === "heavy") {
  const c = await start();
  for (const [name, path] of [["analytics", "/dashboard?view=analytics"], ["client's file", pathOf("client", ids)], ["event sheet", pathOf("sheet", ids)], ["pipeline", "/dashboard?view=pipeline"], ["diary", "/diary"], ["day board", "/hallkeeper/today"], ["reviews", "/dashboard?view=reviews"], ["proposals", "/dashboard?view=proposals"], ["inventory", "/dashboard?view=inventory"], ["loadouts", "/dashboard?view=loadouts"], ["rota", "/dashboard?view=rota"]]) {
    const t = await open({ ...c, build, api: Number(args.api), who: someone(), variant: "today", path, there: null }); await sleep(6000);
    if (name === "event sheet") { const b = t.page.getByRole("button", { name: /PDF|Download|Print/iu }).first(); if (await b.count() > 0) { await b.click({ timeout: 3000 }).catch(() => undefined); await sleep(9000); } }
    const slowest = t.w.asked().sort((a, b) => (b.ms ?? 1e9) - (a.ms ?? 1e9)).slice(0, 3); console.log(`heavy ${args.label ?? ""} | ${name} | ${slowest.map((r) => `${r.asks.slice(0, 70)} ${String(r.status)} ${String(r.ms)} ms`).join(" ; ")}`); await t.close();
  }
  await c.browser.close();
}
console.log(`${args.do} done after ${clock()} s`); await main.end(); process.exit(0);
