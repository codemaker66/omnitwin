// Every read address the staff pages use, timed one at a time against a running stack.mjs. 10x win hunt, 24 Dec 2026.
//
//   node reads.mjs --port=3611 --db=tenx_huge --label=huge [--n=7] [--only=<part of a name>] [--jobs=1]
//
// For each address: the middle and the worst time of n goes (after one go that is thrown away), the size of the answer on
// the line and unpacked, how many statements the database ran, how long it spent on them, and the slowest statement.
import { createRequire } from "node:module";
import { request as httpRequest, Agent } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { RESULTS, TREE } from "./home.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const port = Number(args.port ?? 3611);
const n = Number(args.n ?? 7);
if (!/^tenx_[a-z0-9_]+$/u.test(args.db ?? "")) throw new Error("--db=tenx_* is needed");
const need = createRequire(`${TREE}/packages/api/package.json`);
const { Client } = need("pg");
const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}` });
await db.connect();
const one = async (sql) => { const row = (await db.query(sql)).rows[0]; return row === undefined ? null : Object.values(row)[0]; };

const V = "7a000000-0000-4000-8000-000000000001";
const has = await one("SELECT to_regclass('tenx.counts') IS NOT NULL");
const id = async (kind, k) => has ? one(`SELECT tenx.id('${kind}1', ${k})`) : null;
const now = Date.now();
const iso = (days) => new Date(now + days * 86_400_000).toISOString();
const day = (days) => iso(days).slice(0, 10);
const monday = (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
const busy = {
  contact: await id("contact", 1), other: await id("contact", 77), deal: await id("deal", 1), otherDeal: await id("deal", 4321),
  enquiry: await id("enquiry", 100), proposal: await id("proposal", 1), quote: await id("quote", 1), plan: await id("plan", 1), otherPlan: await id("plan", 2), thread: await id("thread", 1), account: await id("account", 1),
  room: await one(`SELECT id FROM spaces WHERE venue_id = '${V}' ORDER BY sort_order LIMIT 1`),
  client: await id("client", 1), lead: await id("lead", 1),
  booking: await one(`SELECT id FROM bookings WHERE venue_id = '${V}' AND kind = 'ink' AND starts_at > now() ORDER BY starts_at LIMIT 1`),
  event: await one(`SELECT event_id FROM bookings WHERE venue_id = '${V}' AND kind = 'ink' AND starts_at > now() ORDER BY starts_at LIMIT 1`),
};
const q = (o) => new URLSearchParams(o).toString();
const all = [
  ["who am I", "/auth/me"],
  ["venue", `/venues/${V}`], ["venues", "/venues"], ["rooms", `/venues/${V}/spaces`],
  ["enquiries, first page", "/enquiries"], ["enquiries, 100", "/enquiries?limit=100"], ["enquiries, page 20", "/enquiries?limit=50&offset=950"], ["enquiries, new", "/enquiries?state=submitted"],
  ["reply alarm", "/enquiries/reply-alarm"], ["enquiry", `/enquiries/${busy.enquiry}`], ["enquiry history", `/enquiries/${busy.enquiry}/history`], ["enquiry quote", `/enquiries/${busy.enquiry}/quote`],
  ["pipeline", "/crm/pipeline?order=due"], ["pipeline, recent", "/crm/pipeline"], ["pipeline value", "/crm/pipeline/value"],
  ["deals", "/opportunities"], ["deal, busiest", `/opportunities/${busy.deal}`], ["deal", `/opportunities/${busy.otherDeal}`],
  ["clients, find Smith", "/clients/search?q=Smith"], ["clients, find Hendersen", "/clients/search?q=Hendersen"], ["clients, find Mc", "/clients/search?q=Mc"], ["clients, find a phone", "/clients/search?q=07700900412"], ["clients, find a whole name", "/clients/search?q=Fiona%20MacDonald"],
  ["clients, recent", "/clients/recent"], ["clients, upcoming", "/clients/upcoming"],
  ["client file, busiest", `/clients/file/contact/${busy.contact}`], ["client file", `/clients/file/contact/${busy.other}`], ["client profile", `/clients/${busy.client}/profile`], ["lead profile", `/clients/leads/${busy.lead}/profile`],
  ["contact profile, busiest", `/clients/contacts/${busy.contact}/profile`],
  ["people, find Smith", "/people/search?q=Smith"], ["person, busiest", `/people/${busy.contact}`], ["person", `/people/${busy.other}`], ["person's doubles", `/people/${busy.other}/duplicates`], ["organisation", `/people/organisations/${busy.account}`],
  ["proposals", "/proposals"], ["proposals desk", "/proposals/desk"], ["proposal", `/proposals/${busy.proposal}`], ["proposal comments", `/proposals/${busy.proposal}/comments`], ["proposal history", `/proposals/${busy.proposal}/history`],
  ["quotes", "/quotes"], ["quote", `/quotes/${busy.quote}`],
  ["plans", "/configurations"], ["plan names", `/configurations/summaries?${q({ ids: [busy.plan, busy.otherPlan].filter(Boolean).join(",") })}`], ["plans to review", "/configurations/reviews/pending"], ["plan", `/configurations/${busy.plan}`],
  ["diary, a week", `/calendar?${q({ venueId: V, from: iso(-1), to: iso(6) })}`], ["diary, a month", `/calendar?${q({ venueId: V, from: iso(-1), to: iso(34) })}`], ["diary, a year", `/calendar?${q({ venueId: V, from: iso(-30), to: iso(330) })}`],
  ["room layouts in time", `/calendar/layout-timeline?${q({ venueId: V, spaceId: busy.room, from: iso(-1), to: iso(6) })}`],
  ["bookings of an enquiry", `/bookings?${q({ enquiryId: busy.enquiry })}`], ["booking", `/bookings/${busy.booking}`],
  ["event", `/events/${busy.event}`], ["event phases", `/events/${busy.event}/phase-graph`], ["event changes", `/events/${busy.event}/change-feed`],
  ["notices", "/notifications"], ["notices, unread", "/notifications/unread-count"], ["to acknowledge", `/events/awaiting-acknowledgement?${q({ eventIds: busy.event })}`],
  ["requests", `/venues/${V}/requests`], ["threads", `/venues/${V}/threads`], ["thread", `/threads/${busy.thread}`], ["messages, longest", `/threads/${busy.thread}/messages`],
  ["rota, week", `/venues/${V}/rota/week?${q({ start: monday })}`], ["rota, floor", `/venues/${V}/rota/week?${q({ start: monday, view: "floor" })}`], ["rota", `/venues/${V}/rota/week`],
  ["prices", `/venues/${V}/pricing`], ["price desk", `/venues/${V}/pricing-desk`], ["turnaround rules", `/venues/${V}/turnaround-rules`], ["forward book", `/venues/${V}/forward-book`], ["team", `/venues/${V}/team`],
  ["figures: pipeline", `/analytics/pipeline-summary?${q({ venueId: V })}`], ["figures: rooms", `/analytics/room-utilisation?${q({ venueId: V, from: day(-365), to: day(0) })}`], ["figures: venue", `/analytics/venue-dashboard?${q({ venueId: V })}`],
  ["event money", `/events/${busy.event}/revenue-summary`],
  ["changeover", `/hallkeeper/changeover?${q({ from: busy.plan, to: busy.plan })}`], ["event sheet", `/hallkeeper/${busy.plan}/v2`], ["event sheet, short", `/hallkeeper/${busy.plan}/summary`],
  ["decisions", `/decisions`], ["observations", `/venues/${V}/observations?${q({ from: iso(-1), to: iso(1) })}`], ["stock", `/venues/${V}/inventory`], ["ai use", `/venues/${V}/ai-usage`],
].filter(([name]) => args.only === undefined || name.includes(args.only));

const agent = new Agent({ keepAlive: true, maxSockets: 64 });
let turn = 0;
/** One question, as an administrator of the venue. A different one each time, and from a different address: one person may ask 100 times a minute. */
export function ask(path) {
  turn += 1;
  const who = 1 + (turn % 200);
  const token = JSON.stringify({ id: has ? team[who - 1] : "7a000000-0000-4000-8000-000000000011", email: `team1.${who}@example.test`, name: "Made up", role: "admin", platformRole: "none", venueId: V });
  return new Promise((done, failed) => {
    const started = performance.now();
    const r = httpRequest({ host: "127.0.0.1", port, path, agent, headers: { authorization: `Bearer ${token}`, "accept-encoding": "br", "x-forwarded-for": `10.${(turn >> 16) & 255}.${(turn >> 8) & 255}.${turn & 255}` } }, (response) => {
      const parts = [];
      const first = performance.now();
      response.on("data", (c) => parts.push(c));
      response.on("end", () => {
        const wire = Buffer.concat(parts);
        const coding = response.headers["content-encoding"];
        const body = coding === "br" ? brotliDecompressSync(wire) : coding === "gzip" ? gunzipSync(wire) : wire;
        done({ status: response.statusCode, ms: performance.now() - started, firstMs: first - started, wire: wire.length, size: body.length, body });
      });
    });
    r.on("error", failed);
    r.setTimeout(Number(args.limit ?? 60_000), () => { r.destroy(new Error("no answer in time")); });
    r.end();
  });
}
const team = has ? (await db.query("SELECT id FROM tenx.team WHERE v = 1 AND role = 'admin' ORDER BY n")).rows.map((r) => r.id) : [];
const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

const out = [];
for (const [name, path] of all) {
  if (path.includes("null")) { out.push({ name, path, skipped: "no such record" }); continue; }
  try {
    const warm = await ask(path);
    await db.query("SELECT pg_stat_statements_reset()");
    const goes = [];
    // A slow address is asked fewer times: the whole list stays under a few minutes, and a slow one varies less.
    const times = warm.ms > 4_000 ? 2 : warm.ms > 1_000 ? 3 : n;
    for (let i = 0; i < times; i += 1) goes.push(await ask(path));
    const st = (await db.query(`SELECT calls::int, total_exec_time AS ms, rows::int, left(regexp_replace(query, '\\s+', ' ', 'g'), 300) AS q FROM pg_stat_statements
      WHERE query NOT LIKE '%pg_stat_statements%' AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY total_exec_time DESC`)).rows;
    const last = goes[goes.length - 1];
    out.push({ name, path, status: last.status, goes: times, ms: middle(goes.map((g) => g.ms)), worst: Math.max(...goes.map((g) => g.ms)), first: warm.ms, wire: last.wire, size: last.size,
      statements: st.reduce((a, r) => a + r.calls, 0) / times, dbMs: st.reduce((a, r) => a + r.ms, 0) / times, slowest: st[0] === undefined ? null : { ms: st[0].ms / st[0].calls, calls: st[0].calls / times, q: st[0].q },
      note: last.status === 200 ? undefined : last.body.toString("utf8").slice(0, 160) });
  } catch (error) { out.push({ name, path, error: String(error?.message ?? error) }); }
  const r = out[out.length - 1];
  process.stdout.write(r.error ? `${name.padEnd(28)} FAILED ${r.error}\n` : r.skipped ? "" : `${name.padEnd(28)} ${String(r.status)} ${r.ms.toFixed(0).padStart(6)} ms  worst ${r.worst.toFixed(0).padStart(6)}  db ${r.dbMs.toFixed(0).padStart(6)} ms in ${r.statements.toFixed(0).padStart(3)}  ${(r.size / 1024).toFixed(0).padStart(6)} kB (${(r.wire / 1024).toFixed(0)} on the line)${r.note ? `  ${r.note}` : ""}\n`);
}
writeFileSync(`${RESULTS}/reads-${args.label ?? "run"}.json`, JSON.stringify({ at: new Date().toISOString(), args, rows: out }, null, 1));
await db.end();
agent.destroy();
