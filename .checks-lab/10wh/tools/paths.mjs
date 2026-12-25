// What the measuring scripts ask for, and how they ask: every read of the staff pages, the documents and the public addresses.
import { createRequire } from "node:module";
import { request as httpRequest, Agent } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
// The bench folder stands beside this one on a hosted machine; elsewhere TENX_BENCH says where it is.
export const { TREE, RESULTS, HOME } = await import(process.env.TENX_BENCH ?? "../bench/home.mjs");

export const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
export const need = createRequire(`${process.env.TENX_NEED ?? `${TREE}/packages/api`}/package.json`);
export const V = "7a000000-0000-4000-8000-000000000001";
export const port = Number(args.port ?? 3624);

export async function database(name) {
  if (!/^tenx_[a-z0-9_]+$/u.test(name ?? "")) throw new Error("--db=tenx_* is needed");
  const { Client } = need("pg");
  const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${name}` });
  await db.connect();
  return db;
}
const q = (o) => new URLSearchParams(o).toString();

export async function everything(db) {
  const one = async (sql) => { const row = (await db.query(sql)).rows[0]; return row === undefined ? null : Object.values(row)[0]; };
  const has = await one("SELECT to_regclass('tenx.counts') IS NOT NULL");
  if (!has) throw new Error("this database has not been filled");
  const id = (kind, k) => one(`SELECT tenx.id('${kind}1', ${k})`);
  const now = Date.now();
  const iso = (days) => new Date(now + days * 86_400_000).toISOString();
  const day = (days) => iso(days).slice(0, 10);
  const monday = (() => { const d = new Date(now); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  const x = {
    contact: await id("contact", 1), other: await id("contact", 77), deal: await id("deal", 1), otherDeal: await id("deal", 77), enquiry: await id("enquiry", 100), proposal: await id("proposal", 1), quote: await id("quote", 1),
    plan: await id("plan", 1), preview: await id("plan", 2), thread: await id("thread", 1), account: await id("account", 1), client: await id("client", 1), lead: await id("lead", 1),
    room: await one(`SELECT id FROM spaces WHERE venue_id = '${V}' ORDER BY sort_order LIMIT 1`),
    booking: await one(`SELECT id FROM bookings WHERE venue_id = '${V}' AND kind = 'ink' AND starts_at > now() ORDER BY starts_at LIMIT 1`),
    event: await one(`SELECT event_id FROM bookings WHERE venue_id = '${V}' AND kind = 'ink' AND starts_at > now() ORDER BY starts_at LIMIT 1`),
  };
  // A sheet of a layout that nobody has approved is worked out from the layout as it stands; the approved ones of this made-up venue have no stored copy.
  x.draft = await one(`SELECT c.id FROM configurations c WHERE c.venue_id = '${V}' AND c.review_status IN ('draft', 'submitted') AND c.deleted_at IS NULL ORDER BY (SELECT count(*) FROM placed_objects p WHERE p.configuration_id = c.id) DESC, c.id LIMIT 1`);
  x.next = await one(`SELECT c.id FROM configurations c WHERE c.space_id = (SELECT space_id FROM configurations WHERE id = '${x.draft}') AND c.id <> '${x.draft}' AND c.review_status IN ('draft', 'submitted') AND c.deleted_at IS NULL ORDER BY c.id LIMIT 1`);
  const list = async (sql) => (await db.query(sql)).rows.map((r) => Object.values(r)[0]).join(",");
  x.plans = await list(`SELECT id FROM configurations WHERE venue_id = '${V}' AND deleted_at IS NULL ORDER BY id LIMIT 50`);
  x.events = await list(`SELECT DISTINCT event_id FROM bookings WHERE venue_id = '${V}' AND event_id IS NOT NULL AND starts_at BETWEEN now() AND now() + interval '30 days' LIMIT 40`);
  const team = (await db.query("SELECT id FROM tenx.team WHERE v = 1 AND role = 'admin' ORDER BY n")).rows.map((r) => r.id);
  const staff = [
    ["who am I", "/auth/me"], ["venue", `/venues/${V}`], ["venues", "/venues"], ["rooms", `/venues/${V}/spaces`],
    ["enquiries, first page", "/enquiries"], ["enquiries, 100", "/enquiries?limit=100"], ["reply alarm", "/enquiries/reply-alarm"], ["enquiry", `/enquiries/${x.enquiry}`], ["enquiry history", `/enquiries/${x.enquiry}/history`],
    ["pipeline", "/crm/pipeline?order=due"], ["pipeline value", "/crm/pipeline/value"], ["deals", "/opportunities"], ["deal, busiest", `/opportunities/${x.deal}`], ["deal", `/opportunities/${x.otherDeal}`],
    ["clients, find Smith", "/clients/search?q=Smith"], ["clients, recent", "/clients/recent"], ["clients, upcoming", "/clients/upcoming"], ["client file, busiest", `/clients/file/contact/${x.contact}`], ["client file", `/clients/file/contact/${x.other}`],
    ["client profile", `/clients/${x.client}/profile`], ["contact profile, busiest", `/clients/contacts/${x.contact}/profile`],
    ["people, find Smith", "/people/search?q=Smith"], ["person, busiest", `/people/${x.contact}`], ["person", `/people/${x.other}`], ["person's doubles", `/people/${x.other}/duplicates`], ["organisation", `/people/organisations/${x.account}`],
    ["proposals", "/proposals"], ["proposals desk", "/proposals/desk"], ["proposal", `/proposals/${x.proposal}`], ["quotes", "/quotes"],
    ["plans", "/configurations"], ["plan names", `/configurations/summaries?${q({ ids: x.plans })}`], ["plans to review", "/configurations/reviews/pending"], ["plan", `/configurations/${x.plan}`],
    ["diary, a week", `/calendar?${q({ venueId: V, from: iso(-1), to: iso(6) })}`], ["diary, a month", `/calendar?${q({ venueId: V, from: iso(-1), to: iso(34) })}`], ["diary, a year", `/calendar?${q({ venueId: V, from: iso(-30), to: iso(330) })}`],
    ["room layouts in time", `/calendar/layout-timeline?${q({ venueId: V, spaceId: x.room, from: iso(-1), to: iso(6) })}`], ["booking", `/bookings/${x.booking}`],
    ["event", `/events/${x.event}`], ["event phases", `/events/${x.event}/phase-graph`], ["event changes", `/events/${x.event}/change-feed`],
    ["notices", "/notifications"], ["notices, unread", "/notifications/unread-count"], ["to acknowledge", `/events/awaiting-acknowledgement?${q({ eventIds: x.events })}`],
    ["requests", `/venues/${V}/requests`], ["threads", `/venues/${V}/threads`], ["messages, longest", `/threads/${x.thread}/messages`],
    ["rota, week", `/venues/${V}/rota/week?${q({ start: monday })}`],
    ["prices", `/venues/${V}/pricing`], ["price desk", `/venues/${V}/pricing-desk`], ["price advice", `/venues/${V}/pricing-desk/advice`], ["turnaround rules", `/venues/${V}/turnaround-rules`], ["forward book", `/venues/${V}/forward-book`], ["team", `/venues/${V}/team`],
    ["figures: pipeline", `/analytics/pipeline-summary?${q({ venueId: V })}`], ["figures: rooms", `/analytics/room-utilisation?${q({ venueId: V, from: day(-365), to: day(0) })}`], ["figures: venue", `/analytics/venue-dashboard?${q({ venueId: V })}`],
    ["event money", `/events/${x.event}/revenue-summary`], ["changeover", `/hallkeeper/changeover?${q({ from: x.draft, to: x.next })}`],
    ["event sheet", `/hallkeeper/${x.draft}/v2`], ["event sheet, short", `/hallkeeper/${x.draft}/summary`], ["event sheet PDF", `/hallkeeper/${x.draft}/sheet`],
    ["decisions", "/decisions"], ["observations", `/venues/${V}/observations?${q({ from: iso(-1), to: iso(1) })}`], ["stock", `/venues/${V}/inventory`],
    ["stock assessed", `/venues/${V}/inventory/assessment?${q({ from: iso(-1), to: iso(30) })}`],
  ].map(([name, path]) => ({ name, path, as: "admin" }));
  const open = [
    ["public: venues", "/venues"], ["public: venue", `/venues/${V}`], ["public: rooms", `/venues/${V}/spaces`], ["public: sky", `/venues/${V}/sky?${q({ date: day(20) })}`],
    ["public: plan", `/public/configurations/${x.preview}`], ["public: plan, new read", `/plans/${x.preview}`], ["public: plan PDF", `/public/configurations/${x.preview}/plan.pdf`],
    ["live", "/health/live"], ["ready", "/health/ready"],
  ].map(([name, path]) => ({ name, path, as: null }));
  return { list: [...staff, ...open], team, x };
}

export const agent = new Agent({ keepAlive: true, maxSockets: 256 });
let turn = Math.floor(Math.random() * 60_000);
/** The headers of a question by an administrator. */
export const asAdmin = (team, who) => ({ authorization: `Bearer ${JSON.stringify({ id: team[who], email: `team1.${who + 1}@example.test`, name: "Made up", role: "admin", platformRole: "none", venueId: V })}` });
/** One question. A different administrator and a different address each time: one person may ask 100 times a minute. */
export function ask(row, team, { method = "GET", body, limit = 120_000, unpack = false } = {}) {
  turn += 1;
  const who = turn % team.length;
  const headers = { "accept-encoding": "br", "x-forwarded-for": `10.${(turn >> 16) & 255}.${(turn >> 8) & 255}.${turn & 255}`, ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) };
  if (row.as === "admin") Object.assign(headers, asAdmin(team, who));
  return new Promise((done, failed) => {
    const started = performance.now();
    const r = httpRequest({ host: "127.0.0.1", port, path: row.path, agent, method, headers }, (response) => {
      const parts = [];
      response.on("data", (c) => parts.push(c));
      response.on("end", () => {
        const wire = Buffer.concat(parts); const coding = response.headers["content-encoding"];
        const whole = unpack ? (coding === "br" ? brotliDecompressSync(wire) : coding === "gzip" ? gunzipSync(wire) : wire) : null;
        done({ status: response.statusCode, ms: performance.now() - started, wire: wire.length, size: whole?.length, body: whole });
      });
      response.on("error", failed);
    });
    r.on("error", failed);
    r.setTimeout(limit, () => { r.destroy(new Error("no answer in time")); });
    r.end(body);
  });
}
export const door = async (path) => { const r = await fetch(`http://127.0.0.1:${port + 3000}${path}`); return r.json(); };
export const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
export const at = (list, p) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
export const rest = (ms) => new Promise((done) => setTimeout(done, ms));
export const r1 = (v) => (v === undefined || v === null ? null : Math.round(v * 10) / 10);
