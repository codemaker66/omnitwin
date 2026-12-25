// Which pages show nothing, or nothing true, when a first reading fails? Every staff page and desk is opened once well, then once for each of its first readings with that reading failing as a lost line fails it.
//   node sweep.mjs --api=<port> --db=<its database> [--width=16]
import { VENUE, args, builds, clock, db, keep, known, open, people, pool, sleep, start, until } from "./drive.mjs";
import { HOME } from "./bench/home.mjs";
const chrome = await start(); await until(`${HOME}/ready`);
const build = builds(); const main = db(args.db); const someone = await people(main); const ids = await known(main);
const id = async (sql) => { try { return (await main.query(sql)).rows[0]?.id ?? null; } catch (e) { console.log(`no id: ${e.message}`); return null; } };
const event = await id(`select event_id as id from bookings where venue_id = '${VENUE}' and kind = 'ink' and event_id is not null and starts_at > now() order by starts_at limit 1`);
const enquiry = await id(`select id from enquiries where venue_id = '${VENUE}' order by created_at desc limit 1 offset 40`);
const proposal = await id(`select p.id from proposals p join opportunities o on o.id = p.opportunity_id where o.venue_id = '${VENUE}' limit 1`);
const views = ["enquiries", "pipeline", "reviews", "analytics", "proposals", "pricing", "search", "loadouts", "settings", "team", "inventory", "rota"];
const pages = [...views.map((v) => [v, `/dashboard?view=${v}`]), ["one enquiry", enquiry && `/dashboard?view=enquiries&enquiry=${enquiry}`], ["one deal", `/dashboard?view=pipeline&opportunity=${ids.deals[0]}`], ["one proposal", proposal && `/dashboard?view=proposals&proposal=${proposal}`],
  ["one client", `/dashboard?view=search&client=contact:${ids.client}`], ["diary", "/diary"], ["day board", "/hallkeeper/today"], ["wall", "/hallkeeper/today?register=wall"], ["room plans", "/hallkeeper/rooms"], ["event sheet", `/hallkeeper/${ids.plan}`],
  ["event day", event && `/ops/events/${event}`], ["client's event", event && `/events/${event}`], ["proposal preview", proposal && `/proposal-preview/${proposal}`]].filter(([, path]) => path);
const plain = (url) => { const u = new URL(url); return u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "<id>") + (u.searchParams.has("limit") ? `?limit=${u.searchParams.get("limit")}` : ""); };
const rows = [];
async function look(name, path, failing) {
  const t = await open({ ...chrome, build, api: Number(args.api), who: someone(), variant: "today", path: "/accessibility", there: null }); const asked = new Set();
  try {
    t.page.on("request", (r) => { if (r.url().startsWith(t.w.api) && r.method() === "GET") asked.add(plain(r.url())); });
    if (failing !== null) await t.page.route((url) => url.origin === t.w.api && plain(url.href) === failing, (r) => (r.request().method() === "GET" ? r.abort("failed") : r.continue()));
    await t.page.goto(t.w.site + path, { waitUntil: "commit" }); await sleep(8000); const s = await t.watch();
    return { name, failing, asked: [...asked], now: s.now, press: s.press, errors: t.errors };
  } finally { await t.close(); }
}
const well = await pool(pages.map(([name, path]) => () => look(name, path, null)), Number(args.width ?? 16)); const jobs = [];
const FAIL = /could not|couldn|did not|didn.t|not loaded|unavailable|not be (read|reached|loaded)|try again|went wrong|no answer|failed|can.?not|unread|not read|check your connection|not known|unable/iu;
for (const w of well) {
  if (w?.asked === undefined) continue;
  for (const failing of w.asked) jobs.push(async () => {
    const r = await look(w.name, pages.find(([n]) => n === w.name)[1], failing); const words = FAIL.exec(r.now)?.[0] ?? null; const wasThere = FAIL.exec(w.now)?.[0] ?? null;
    const lost = w.now.split(/(?<=[.!?])\s|\s{2,}/u).length; rows.push({ ...r, words, wasThere, same: r.now === w.now, well: w.now, lost }); keep("sweep", rows);
    const what = r.press.length > 0 ? "offers again" : words !== null && wasThere === null ? `says it (${words})` : r.now === w.now ? "LOOKS JUST AS WHEN ALL IS WELL" : "SAYS NOTHING";
    console.log(`sweep | ${w.name} | ${failing} | ${what} | ${r.press.join(", ") || "-"} | ${r.now.length} letters against ${w.now.length} | ${what.startsWith("offers") ? "" : r.now.slice(0, 260)}`);
  });
}
console.log(`${clock()} s: ${String(well.length)} pages, ${String(jobs.length)} readings to fail`);
await pool(jobs, Number(args.width ?? 16)); console.log(`all done after ${clock()} s`); await main.end(); await chrome.browser.close(); process.exit(0);
