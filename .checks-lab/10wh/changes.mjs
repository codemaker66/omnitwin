// A change on its way when the line dies: what the page says, for how long, and how many times the change reaches the API and stands in the database.
// A note on a deal is sent without a key; a message to the floor carries one. The line dies before the change reached the API, or after the API took it.
//   node changes.mjs --api=<port> --db=<its database> [--width=20]
import { PAGES, args, builds, clock, db, go, keep, known, open, people, pool, row, s1, sleep, start, until } from "./drive.mjs";
import { HOME } from "./bench/home.mjs";
const API = Number(args.api); const LIMIT = Number(args.limit ?? 100_000);
const chrome = await start(); await until(`${HOME}/ready`);
const build = builds(); const main = db(args.db); const someone = await people(main); const ids = await known(main); await chrome.settled();
console.log(`${clock()} s: begun, browser ${chrome.browser.version()}`);
const rows = []; let deal = 0;

const KINDS = {
  "note, no key": {
    path: () => { deal += 1; return `/dashboard?view=pipeline&opportunity=${ids.deals[deal % ids.deals.length]}`; }, there: ".pl-note-form textarea",
    post: (p) => /^POST \/opportunities\/[0-9a-f-]+\/activities/u.test(p), table: "activities",
    fill: (page, words) => page.locator(".pl-note-form textarea").fill(words),
    press: (page) => page.locator(".pl-note-form button[type=submit]").click(),
    says: () => { const f = document.querySelector(".pl-note-form"); if (f === null) return "the note's form is gone"; const e = [...document.querySelectorAll(".enq-confirm__error")].map((x) => x.innerText).join(" "); return `${f.querySelector("button").innerText.trim()} | words kept: ${String(f.querySelector("textarea").value !== "")} | ${e}`; },
  },
  "message, key": {
    path: () => "/hallkeeper/today", there: "button.dayboard-slab",
    post: (p) => /^POST \/threads\/[0-9a-f-]+\/messages/u.test(p), table: "messages",
    fill: async (page, words) => {
      await page.locator("button.dayboard-slab").first().click(); const region = page.getByRole("region", { name: /^Requests for /u }).first();
      await region.getByRole("tab", { name: "Floor notes" }).click(); await region.getByLabel("Note to the floor").fill(words);
    },
    press: (page) => page.getByRole("region", { name: /^Requests for /u }).first().getByRole("button", { name: "Send" }).click(),
    says: () => { const b = document.querySelector('[aria-label^="Requests for"] form, section form textarea')?.closest("form") ?? null; const box = [...document.querySelectorAll("textarea")].at(-1); if (box === undefined) return "the box is gone"; const f = b ?? box.closest("form") ?? box.parentElement; return `${f.innerText.replace(/\s+/gu, " ").trim().slice(0, 260)} | words kept: ${String(box.value !== "")}`; },
  },
};
const mark = Math.random().toString(36).slice(2, 7); let count = 0;
async function one(kind, dies, then, variant) {
  const k = KINDS[kind]; count += 1; const words = `Words ${mark}-${String(count)}`; const fault = { on: (m, p, times) => times === 1 && k.post(`${m} ${p}`), act: "die after the API took it", gap: 0 };
  const t = await open({ ...chrome, build, api: API, who: someone(), variant, path: k.path(), there: k.there, fault: dies === "after" ? fault : null });
  try {
    await t.page.waitForFunction(() => window.__watch.thereAt !== null, null, { timeout: 60_000 }); await sleep(1500); await k.fill(t.page, words); await sleep(1500);
    if (dies === "before") { t.w.die(0); await sleep(100); }
    const from = performance.now(); await k.press(t.page); if (dies === "none") t.w.faulted = from; const said = []; let left = false; let there = null;
    while (performance.now() - from < (dies === "none" ? 5000 : LIMIT)) {
      if (then === "opens the Diary" && !left && performance.now() - from > 12_000) {
        left = performance.now() - from; await t.page.evaluate((s) => { window.__watch.there = s; window.__watch.thereAt = null; }, PAGES.diary.there); await go(t.page, "Diary");
      }
      const now = await t.page.evaluate(k.says); if (!left && now !== said.at(-1)?.[1]) said.push([Math.round(performance.now() - from), now]);
      if (left && there === null) { const s = await t.watch(); if (s.thereAt !== null) there = Math.round(t.wall(s.thereAt) + t.w.faulted - from - left); }
      await sleep(250);
    }
    const seen = await t.watch(); const arrived = t.w.asked().filter((r) => k.post(r.asks)); const { rows: kept } = await main.query(`select count(*)::int as n from ${k.table} where body = $1`, [words]);
    const r = row(t, { ...seen, presses: [] }, { part: "change", kind, dies, then, variant, words, saidOfIt: said, arrived: arrived.map((a) => ({ at: Math.round(a.at - (from - t.w.began)), status: a.status, key: a.key })), kept: kept[0].n, diary: there });
    rows.push(r); keep("changes", rows);
    console.log(`change | ${kind} | line dies ${dies} | ${then} | ${variant} | reached the API ${String(arrived.length)} times at ${r.arrived.map((a) => s1(a.at)).join(", ")} s | rows ${String(r.kept)} | diary there ${there === null ? "-" : `${s1(there)} s after the press`} | lines ${JSON.stringify(r.lines ?? {})} | tiny ${String(r.tiny)} | says ${said.slice(0, 6).map(([at, w]) => `${s1(at)} s: ${w.slice(0, 200)}`).join(" >> ")}${left ? ` || afterwards beside it: ${(seen.now.split("|| beside it: ")[1] ?? "nothing").slice(0, 200)}` : ""}`);
  } finally { await t.close(); }
}
// The first message opens the floor's thread; it goes over a well line, as does one note.
for (const kind of Object.keys(KINDS)) { try { await one(kind, "none", "waits", "today"); } catch (e) { console.log(`WENT WRONG at first: ${kind}: ${e.message.slice(0, 400)}`); } }
const jobs = [];
for (const kind of Object.keys(KINDS)) for (const dies of ["before", "after"]) for (const then of ["waits", "opens the Diary"]) for (const variant of ["today", "a", "x", "abd", "abdx"]) jobs.push(() => one(kind, dies, then, variant));
await pool(jobs, Number(args.width ?? 20));
console.log(`all done after ${clock()} s`); await main.end(); await chrome.browser.close(); process.exit(0);
