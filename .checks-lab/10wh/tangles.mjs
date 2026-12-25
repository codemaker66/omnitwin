// Made-up tangles of people, accounts, guest leads and enquiries, with shared, capital and blank-ended addresses and rows of another venue; and the walk along their links before and after, from every
// record of each. Run by tsx from packages/api. --db= --before=<tree> --n=<tangles> [--file=client-file.ts] [--index=forced] [--make]
import { pathToFileURL } from "node:url"; import { createRequire } from "node:module";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.slice(2).split("="); return [k, v.join("=")]; })); if (!/^tenx_[a-z0-9_]+$/u.test(args.db)) throw new Error("only tenx_*");
const after = args.after ?? process.env.GITHUB_WORKSPACE; const need = createRequire(`${args.need ?? after}/packages/api/package.json`); const pg = need("pg"); const { drizzle } = need("drizzle-orm/node-postgres");
const from = (tree) => import(pathToFileURL(`${tree}/packages/api/src/services/${args.file ?? "client-file.ts"}`).href); const [was, is] = [await from(args.before), await from(after)];
const pool = new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}`, max: 1 }); const db = drizzle(pool); const q = async (t, v) => (await pool.query(t, v)).rows;
const V = "7a000000-0000-4000-8000-000000000001"; const [{ id: other }] = await q("SELECT id FROM venues WHERE id <> $1 ORDER BY id LIMIT 1", [V]); const N = Number(args.n ?? 160);
let seed = 20261225; const chance = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; const upTo = (n) => Math.floor(chance() * n); const one = (l) => l[upTo(l.length)];
if ("make" in args) {
  const rooms = Object.fromEntries((await q("SELECT DISTINCT ON (venue_id) venue_id, id FROM spaces ORDER BY venue_id, id")).map((r) => [r.venue_id, r.id])); await q("DROP TABLE IF EXISTS tenx.tangles"); await q("CREATE TABLE tenx.tangles (n int, venue_id uuid, kind text, id uuid)");
  for (let n = 0; n < N; n += 1) {
    const pre = `tangle${n}.${args.make}`; const addresses = Array.from({ length: 1 + upTo(4) }, (_, i) => `${pre}${i}@example.test`); const written = (a) => one([a, a, a, a.toUpperCase(), ` ${a} `, `${a}\u00a0`, a.replace("tangle", "Tangle")]);
    const people = [], accounts = [], enquiries = [];
    for (let i = 0; i < 1 + upTo(4); i += 1) { const venue = chance() < 0.15 ? other : V; const a = chance() < 0.7 ? one(addresses) : null;
      const [{ id }] = await q("INSERT INTO contacts (venue_id, name, email, deleted_at) VALUES ($1, $2, $3, $4) RETURNING id", [venue, `Tangle ${n} person ${i}`, a, chance() < 0.12 ? new Date() : null]); people.push({ id, venue });
      if (a !== null) await q("INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value) VALUES ($1, $2, 'email', $3::text, $3::text) ON CONFLICT DO NOTHING", [venue, id, a]); }
    for (let i = 0; i < upTo(4); i += 1) accounts.push((await q("INSERT INTO users (email, name, role) VALUES ($1, $2, 'client') RETURNING id", [`${pre}account${i}@example.test`, `Tangle ${n} account ${i}`]))[0].id);
    for (let i = 0; i < 2 + upTo(12); i += 1) { const venue = chance() < 0.15 ? other : V; const mine = people.filter((p) => p.venue === venue); const a = chance() < 0.8 ? written(one(addresses)) : null;
      const [{ id }] = await q("INSERT INTO enquiries (venue_id, space_id, state, name, email, guest_name, guest_email, user_id, contact_id, created_at) VALUES ($1, $2, 'submitted', $3::text, $4, $3::text, $5, $6, $7, now() - $8 * interval '1 minute') RETURNING id",
        [venue, rooms[venue], `Tangle ${n}`, addresses[0], a, accounts.length > 0 && chance() < 0.4 ? one(accounts) : null, mine.length > 0 && chance() < 0.35 ? one(mine).id : null, upTo(9)]); enquiries.push({ id, venue }); }
    for (const p of people) { const mine = enquiries.filter((e) => e.venue === p.venue); if (mine.length > 0 && chance() < 0.3) await q("UPDATE contacts SET source_enquiry_id = $2 WHERE id = $1", [p.id, one(mine).id]); }
    const leads = []; for (const a of new Set((await q("SELECT DISTINCT guest_email a FROM enquiries WHERE id = ANY($1) AND guest_email IS NOT NULL", [enquiries.map((e) => e.id)])).map((r) => r.a))) if (chance() < 0.8) {
      const first = await q("SELECT id FROM enquiries WHERE guest_email = $1 ORDER BY created_at, id LIMIT 1", [a]); const again = chance() < 0.3;
      const rows = await q("INSERT INTO guest_leads (email, name, first_enquiry_id, converted_to_user_id, created_at, updated_at) VALUES ($1, $2, $3, $4, now() - interval '2 days', now() - $5 * interval '1 day') ON CONFLICT DO NOTHING RETURNING id",
        [a, `Tangle ${n}`, chance() < 0.85 ? first[0].id : null, accounts.length > 0 && chance() < 0.5 ? one(accounts) : null, again ? 1 : 2]); leads.push(...rows.map((r) => r.id)); }
    for (const [kind, l] of [["contact", people.filter((p) => p.venue === V).map((p) => p.id)], ["user", accounts], ["lead", leads]]) for (const id of l) await q("INSERT INTO tenx.tangles VALUES ($1, $2, $3, $4)", [n, V, kind, id]);
  }
  await q("ANALYZE"); console.log(`TANGLES ${N} made, ${(await q("SELECT count(*)::int n FROM tenx.tangles"))[0].n} records of this venue to start from`);
}
if (args.index === "forced") { await q("SET enable_seqscan = off"); await q("SET TimeZone = 'Asia/Kathmandu'"); await q("SET random_page_cost = 1"); }
const all = await q("SELECT n, kind, id FROM tenx.tangles ORDER BY n, kind, id"); const starts = all.map((r) => [{ kind: r.kind, id: r.id }]);
for (let n = 0; n < N; n += 1) { const l = all.filter((r) => r.n === n).map((r) => ({ kind: r.kind, id: r.id })); if (l.length > 1) starts.push(l); if (l.length > 2) starts.push([one(l), one(l)]); }
const set = (x) => JSON.stringify([...new Set([...x].map((e) => JSON.stringify(e)))].sort()); const said = (l) => JSON.stringify({ contacts: set(l.contacts), users: set(l.users), leads: set(l.leads), enquiries: set(l.enquiries), edges: set(l.edges), complete: l.complete });
let same = 0, stopped = 0, further = 0; const began = performance.now(); for (const s of starts) { const x = await was.linkPeople(db, V, s), y = await is.linkPeople(db, V, s); if (!x.complete) stopped += 1; if (x.contacts.size + x.users.size + x.leads.size > s.length) further += 1;
  if (said(x) === said(y)) same += 1; else if (starts.length - same < 4) console.log("  DIFFERS", JSON.stringify(s), said(x).slice(0, 400), said(y).slice(0, 400)); }
console.log(`WALKS ${args.file ?? "as it is"}, ${args.index === "forced" ? "index use forced" : "as the database likes"}: ${same} of ${starts.length} the same; ${further} reached somebody else, ${stopped} stopped at the limit; ${Math.round((performance.now() - began) / 1000)} s`); await pool.end(); if (same < starts.length || starts.length < N) process.exitCode = 1;
