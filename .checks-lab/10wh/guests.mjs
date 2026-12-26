// What an office and the guests on the same wifi can do in one minute, before and after at the same time, on the throwaway servers of this machine.
// The guests come one after the other over half a minute. Each opens a plan that was sent to them, makes a plan of their own (the planner's first reads, the new plan, one save) and sends the enquiry form.
// The office: ten computers, a login each, with the Diary, the Day Board and a desk page open on each, and two changes in the Diary, after which those pages read again. Either all of them come back at once,
// as after a release, or the server knows them already and they open their pages one computer after the other. No browser is opened: every request is one that the page makes by its own code (packages/web/src at this version;
// the public pages and the form ask the server nothing before the enquiry is sent), and a page that is refused goes no further.
// The rule fixed before: in no row is a guest or the office refused more than before; with up to ten guests nobody is refused anything after; and an answer that is neither good nor a refusal (a slow machine
// can bring one) comes no more often than before, and is less than one in a hundred.
//   node guests.mjs --before=3611 --after=3621 --db=tenx_f1 --slug=trades-hall-glasgow --out=<folder> [--guests=0,10,20,30,50] [--rounds=2]
import { createSign, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const HOME = process.env.TENX_HOME; const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`);
const WebSocket = createRequire(need.resolve("@fastify/websocket"))("ws"); const { Client } = need("pg");
const V = "7a000000-0000-4000-8000-000000000001"; const COMPUTERS = 10; const ARRIVE_MS = 30_000; const BACK_AT = 8_000; const CHANGES_AT = [14_000, 24_000];
const SIDES = [["before", Number(args.before)], ["after", Number(args.after)]];
const GUESTS = (args.guests ?? "0,10,20,30,50").split(",").map(Number); const ROUNDS = Number(args.rounds ?? 2);
const OFFICE = { release: "the office comes back after a release", calm: "the office opens its pages, one computer after the other" };
const COUNTED = { sent: "guests: a plan sent to them", own: "guests: a plan of their own", form: "guests: the enquiry form", reads: "office: reads", changes: "office: changes", lines: "office: live lines" };
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

// --- One request, one token, one line ---------------------------------------------------------------------------------
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"); const keys = new Map();
function token(port, member) {
  if (!keys.has(port)) keys.set(port, readFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const words = `${b64({ alg: "RS256", kid: "made-up-kid", typ: "JWT" })}.${b64({ sub: `user_made_up_1_${member}`, iss: "https://clerk.made-up.test", sid: randomUUID(), iat: now - 5, nbf: now - 5, exp: now + 120 })}`;
  return `${words}.${createSign("RSA-SHA256").update(words).sign(keys.get(port), "base64url")}`;
}
async function ask(port, from, path, { bearer, body, method = body === undefined ? "GET" : "POST", headers = {} } = {}) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: AbortSignal.timeout(20_000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "x-forwarded-for": from, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }), ...headers } });
    const text = await r.text(); let data; try { data = JSON.parse(text).data; } catch { data = undefined; }
    return { status: r.status, data, path: path.split("?")[0], text: text.slice(0, 160) };
  } catch (error) { return { status: 0, path: path.split("?")[0], text: String(error).slice(0, 160) }; }
}
/** Opens a line of the Diary, signs in there and keeps it open; what it was told first. */
const openLine = (one, bearer, words) => new Promise((done) => {
  const ws = new WebSocket(`ws://127.0.0.1:${one.port}/ws/diary`, { headers: { "x-forwarded-for": one.from }, perMessageDeflate: false }); one.open.push(ws); const late = setTimeout(() => { done("no answer"); }, 20_000);
  const told = (said) => { clearTimeout(late); done(said); };
  ws.on("open", () => { ws.send(JSON.stringify({ type: "auth", token: bearer, ...words })); });
  ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "hello") told("open"); else if (m.type === "ping") ws.send(JSON.stringify({ type: "ping" })); else if (m.type === "error") { told(m.code === "RATE_LIMITED" ? 429 : m.code); ws.close(); } });
  ws.on("unexpected-response", (_request, answer) => { told(answer.statusCode); answer.resume(); ws.terminate(); }); ws.on("error", () => undefined); ws.on("close", () => { told("closed without a word"); });
});
/** Notes one thing that a guest or the office did: whether it was refused, and any answer that is neither a refusal nor a good one. */
function note(one, what, statuses, detail = "") {
  const c = one.counts[what]; c.asked += 1;
  if (statuses.includes(429)) c.refused += 1; else if (statuses.some((s) => s !== 200 && s !== 201 && s !== "open")) one.odd.push(`${what} ${statuses.join(" ")} ${detail}`);
}

// --- What the office's pages read (as in crowd.mjs) --------------------------------------------------------------------
const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}`, application_name: "watcher" }); await db.connect();
const plus = (d, n) => new Date(d.getTime() + n * 86_400_000); const today = new Date(); today.setUTCHours(4, 0, 0, 0);
const monday = new Date(); monday.setUTCHours(0, 0, 0, 0); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
const span = (from, to) => new URLSearchParams({ venueId: V, from: from.toISOString(), to: to.toISOString() }).toString(); const range = new URLSearchParams({ from: today.toISOString(), to: plus(today, 1).toISOString() }).toString();
const events = (await db.query(`SELECT DISTINCT event_id FROM bookings WHERE venue_id = $1 AND event_id IS NOT NULL AND starts_at < $3 AND ends_at > $2 AND event_id::text ~ '^.{14}[1-8].{4}[89ab]' LIMIT 100`, [V, today, plus(today, 1)])).rows.map((r) => r.event_id);
const bookings = (await db.query(`SELECT id, title FROM bookings WHERE venue_id = $1 AND kind = 'ink' AND starts_at > now() + interval '1 day' AND id::text ~ '^.{14}[1-8].{4}[89ab]' ORDER BY starts_at LIMIT 100`, [V])).rows; await db.end();
const WEEK = `/calendar?${span(monday, plus(monday, 7))}`; const TRAY = `/enquiries?states=submitted%2Cunder_review&order=created_desc&venueId=${V}&limit=51`; const BOARD = `/calendar?${span(today, plus(today, 1))}`;
const FLOOR = [`/events/awaiting-acknowledgement?eventIds=${events.join(",")}&${range}`, `/venues/${V}/supplier-arrivals?${range}`]; const BELL = ["/notifications/unread-count", "/notifications?status=unread&limit=12"];
const ROTA = `/venues/${V}/rota/week?start=${monday.toISOString().slice(0, 10)}&view=floor`; const CHECKS = `/venues/${V}/building-checks?day=${today.toISOString().slice(0, 10)}`;
const read = async (one, bearer, path) => { const a = await ask(one.port, one.from, path, { bearer }); note(one, "reads", [a.status], `${a.path} ${a.text}`); return a.status === 200; };
const line = async (one, bearer, words) => { const said = await openLine(one, bearer, words); note(one, "lines", [said]); return said === "open"; };
const board = async (one, bearer, more = []) => { if (await read(one, bearer, BOARD)) await Promise.all([...FLOOR, ...more].map((path) => read(one, bearer, path))); };
/** The three pages of one computer as they open or come back. */
const pages = (one, bearer) => Promise.all([
  line(one, bearer, { device: "desk" }), read(one, bearer, WEEK), read(one, bearer, TRAY), wait(5000).then(() => Promise.all([read(one, bearer, `/calendar?${span(plus(monday, 7), plus(monday, 14))}`), read(one, bearer, `/calendar?${span(plus(monday, -7), monday)}`)])),
  line(one, bearer, { device: "desk" }), board(one, bearer, [ROTA]),
  ...[1, 2, 3].map(async (page) => { if (await line(one, bearer, { presence: false })) await Promise.all([...BELL, ...(page === 2 ? [`/venues/${V}/requests?status=open&limit=200`, `/venues/${V}/observations?${range}`] : [])].map((path) => read(one, bearer, path))); }),
]);
async function office(one, began, kind) {
  const at = async (ms) => { await wait(Math.max(0, began + ms - performance.now())); };
  await Promise.all([
    ...one.people.map(async (person, n) => {
      if (kind === "release") { await at(BACK_AT + n * 100); await pages(one, person.bearer); return; }
      await at(2000 + n * 2500); await pages(one, person.bearer);
      // The sign-in library makes a new token every minute, and the Day Board asks again of its own accord.
      person.bearer = token(one.port, person.member); await wait(4000); await Promise.all([...FLOOR, CHECKS].map((path) => read(one, person.bearer, path)));
    }),
    ...CHANGES_AT.map(async (ms, nth) => {
      await at(ms); const booking = bookings[(one.nth * 2 + nth) % bookings.length];
      const a = await ask(one.port, one.from, `/bookings/${booking.id}`, { bearer: one.people[nth].bearer, method: "PATCH", body: { title: `${booking.title.slice(0, 60)} ${one.nth}.${nth}` }, headers: { "idempotency-key": randomUUID() } });
      note(one, "changes", [a.status], a.text); if (a.status !== 200) return;
      await wait(300); await Promise.all(one.people.map((p) => Promise.all([read(one, p.bearer, WEEK), read(one, p.bearer, TRAY), board(one, p.bearer)])));
    }),
  ]);
}

// --- What a guest does -------------------------------------------------------------------------------------------------
const roomOf = (list) => list?.[0]?.id;
/** The planner's own way: the venues, then the venue and its rooms, then the room and the new plan, then the first save. The first refusal ends it. */
async function plan(port, from) {
  const said = []; let words = ""; const go = async (...asked) => { const all = await Promise.all(asked.map(([path, more]) => ask(port, from, path, more))); said.push(...all.map((a) => a.status)); const bad = all.find((a) => a.status !== 200 && a.status !== 201); if (bad !== undefined) words = `${bad.path} ${bad.text}`; return bad === undefined ? all.map((a) => a.data) : null; };
  if (await go(["/venues"]) === null) return { said, words };
  const room = roomOf((await go([`/venues/${V}/spaces`], [`/venues/${V}`]))?.[0]); if (room === undefined) return { said, words: words || "no room" };
  const made = (await go(["/public/configurations", { body: { spaceId: room } }], [`/venues/${V}/spaces/${room}`]))?.[0]; if (made === undefined) return { said, words };
  await go([`/public/configurations/${made.id}/objects/batch`, { body: { expectedRevision: made.revision ?? 1, objects: [] } }]); return { said, words, made };
}
async function guest(one, began, n, of) {
  await wait(Math.max(0, began + ((n + 0.5) * ARRIVE_MS) / of - performance.now()));
  const sent = await ask(one.port, one.from, `/public/plan-views/${one.sentPlan}`); note(one, "sent", [sent.status], sent.text);
  await wait(200); const own = await plan(one.port, one.from); note(one, "own", own.said, own.words);
  await wait(200); const form = await ask(one.port, one.from, "/public/enquiries", { body: { venueSlug: args.slug, source: "website", email: `guest-${one.nth}-${n}@example.test`, eventType: "wedding" } }); note(one, "form", [form.status], form.text);
}

// --- The trials: every number of guests at once, each house on an address of its own that nobody has used ---------------------
const plans = new Map();
for (const [when, port] of SIDES) {
  const { made, said, words } = await plan(port, "198.19.255.1"); const link = made === undefined ? undefined : await ask(port, "198.19.255.1", `/public/configurations/${made.id}/view-tokens`, { method: "POST" });
  if (link?.data?.token === undefined) { console.log(`GATE guests: NOT met; no plan could be sent, ${when}: ${said.join(" ")} ${words} ${link?.status ?? ""} ${link?.text ?? ""}`); process.exit(1); }
  plans.set(port, link.data.token);
}
const rows = []; const odd = []; let nth = 0;
for (let round = 1; round <= ROUNDS; round += 1) for (const kind of Object.keys(OFFICE)) {
  await Promise.all(GUESTS.map(async (guests, g) => {
    nth += 1; const mine = nth; await wait(g * 1000);
    await Promise.all(SIDES.map(async ([when, port]) => {
      const one = { nth: mine, port, from: `198.19.${mine}.1`, open: [], odd: [], sentPlan: plans.get(port), counts: Object.fromEntries(Object.keys(COUNTED).map((what) => [what, { asked: 0, refused: 0 }])) };
      one.people = Array.from({ length: COMPUTERS }, (_, c) => { const member = 1 + (((mine - 1) * COMPUTERS + c) % 200); return { member, bearer: token(port, member) }; });
      // The server knows them already: each has asked for something before, on an address that is not this one.
      if (kind === "calm") for (const [c, p] of one.people.entries()) { const a = await ask(port, `198.19.${mine}.${c + 10}`, "/auth/me", { bearer: p.bearer }); if (a.status !== 200) one.odd.push(`known before ${a.status} ${a.text}`); }
      const began = performance.now(); await Promise.all([office(one, began, kind), ...Array.from({ length: guests }, (_, n) => guest(one, began, n, guests))]);
      for (const ws of one.open) ws.terminate();
      rows.push({ round, kind, guests, when, counts: one.counts }); odd.push(...one.odd.map((words) => ({ when, words: `${OFFICE[kind]}, ${guests} guests: ${words}` })));
    }));
  }));
}
// --- Side by side ------------------------------------------------------------------------------------------------------
let bad = 0; const sum = (kind, guests, when, what) => rows.filter((r) => r.kind === kind && r.guests === guests && r.when === when).reduce((s, r) => ({ asked: s.asked + r.counts[what].asked, refused: s.refused + r.counts[what].refused }), { asked: 0, refused: 0 });
console.log(`GUESTS refused of how many, before / after, ${ROUNDS} rounds together\n| the office | guests in the minute | ${Object.values(COUNTED).join(" | ")} |\n|---|---|${"---|".repeat(Object.keys(COUNTED).length)}`);
for (const kind of Object.keys(OFFICE)) for (const guests of GUESTS) {
  const cells = Object.keys(COUNTED).map((what) => [what, sum(kind, guests, "before", what), sum(kind, guests, "after", what)]);
  console.log(`| ${OFFICE[kind]} | ${guests} | ${cells.map(([, b, a]) => (b.asked + a.asked === 0 ? "none" : `${b.refused} of ${b.asked} / ${a.refused} of ${a.asked}`)).join(" | ")} |`);
  for (const [what, b, a] of cells) if (a.refused > b.refused || (guests <= 10 && a.refused > 0)) { bad += 1; console.log(`GATE guests: ${OFFICE[kind]}, ${guests} guests, ${COUNTED[what]}: ${a.refused} refused after, ${b.refused} before`); }
}
const all = rows.reduce((s, r) => s + Object.values(r.counts).reduce((n, c) => n + c.asked, 0), 0); const [oddBefore, oddAfter] = ["before", "after"].map((when) => odd.filter((one) => one.when === when).length);
console.log(`OTHER ANSWERS, neither good nor a refusal: ${oddBefore} before, ${oddAfter} after, of ${all}${odd.slice(0, 12).map((one) => `\n  ${one.when}, ${one.words}`).join("")}`);
if (oddAfter > oddBefore || odd.length * 100 >= all) { bad += 1; console.log("GATE guests: too many other answers"); }
writeFileSync(join(args.out, "guests.json"), JSON.stringify({ rows, odd }, null, 1));
console.log(bad === 0 ? "GATE guests: met in every row" : `GATE guests: NOT met, ${bad}`); process.exit(bad === 0 ? 0 : 1);
