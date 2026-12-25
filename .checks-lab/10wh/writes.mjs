// What the indexes cost a save: single rows put into each table, one database after the other, turn about; the time of the insert itself and the log it writes. --databases=a,b,c --n=400
import { writeFileSync } from "node:fs";
import { args, connect, RESULTS, V } from "./lib.mjs";
const names = args.databases.split(","); const dbs = []; for (const n of names) { const c = await connect(n); await c.query("SET session_replication_role = replica"); await c.query("SET synchronous_commit = off"); dbs.push(c); }
const room = (await dbs[0].query("SELECT id FROM spaces WHERE venue_id = $1 LIMIT 1", [V])).rows[0].id;
const first = ["Ailsa", "Fiona", "Morag", "Callum", "Hamish"], last = ["Smith", "Robertson", "MacDonald", "Campbell", "Hamilton"];
const who = (i) => ({ name: `${first[i % 5]} ${last[(i * 3) % 5]}`, mail: `new.person.${i}@example.test`, phone: `07700 9${String(10000 + i).slice(-5)}`, digits: `077009${String(10000 + i).slice(-5)}` });
const tables = {
  contacts: ["INSERT INTO contacts (venue_id, name, email, phone) VALUES ($1, $2, $3, $4)", (p) => [V, p.name, p.mail, p.phone]],
  contact_points: ["INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value) SELECT $1::uuid, id, 'email', $2::text, $2::text FROM contacts WHERE email = $2::text AND venue_id = $1::uuid LIMIT 1", (p) => [V, p.mail]],
  enquiries: ["INSERT INTO enquiries (venue_id, space_id, name, email, guest_name, guest_email, guest_phone, state) VALUES ($1, $2, $3::text, $4::text, $3::text, $4::text, $5, 'submitted')", (p) => [V, room, p.name, p.mail, p.phone]],
  guest_leads: ["INSERT INTO guest_leads (email, name, phone) VALUES ($1, $2, $3)", (p) => [p.mail, p.name, p.phone]],
  client_accounts: ["INSERT INTO client_accounts (venue_id, name) VALUES ($1, $2)", (p) => [V, `${p.name} Events`]],
  configurations: ["INSERT INTO configurations (venue_id, space_id, name, layout_style) VALUES ($1, $2, $3, 'dinner-rounds')", (p) => [V, room, `${p.name} wedding`]],
  opportunities: ["INSERT INTO opportunities (venue_id, title) VALUES ($1, $2)", (p) => [V, `Wedding of ${p.name}`]],
  proposals: ["INSERT INTO proposals (venue_id, title) VALUES ($1, $2)", (p) => [V, `Proposal for ${p.name}`]],
  users: ["INSERT INTO users (email, name, phone, role) VALUES ($1, $2, $3, 'client')", (p) => [p.mail, p.name, p.phone]],
};
const size = (await Promise.all(dbs.map((c) => c.query("SELECT pg_database_size(current_database())::float8 AS bytes")))).map((r) => r.rows[0].bytes);
const out = { databases: names, bytes: size, tables: {} }; const n = Number(args.n ?? 400);
for (const [table, [text, values]] of Object.entries(tables)) {
  const ms = dbs.map(() => []), log = dbs.map(() => 0);
  for (let i = 0; i < n; i += 1) for (let d = 0; d < dbs.length; d += 1) { const at = (i + d) % dbs.length; const p = who(i);
    const r = await dbs[at].query(`EXPLAIN (ANALYZE, WAL, TIMING OFF, FORMAT JSON) ${text}`, values(p)).catch((e) => { throw new Error(`${table}: ${e.message}`); });
    const plan = r.rows[0]["QUERY PLAN"][0]; if (i >= 20) { ms[at].push(plan["Execution Time"]); log[at] += plan.Plan["WAL Bytes"]; } }
  const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)], mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  out.tables[table] = names.map((name, d) => ({ name, middleMs: +mid(ms[d]).toFixed(3), meanMs: +mean(ms[d]).toFixed(3), worstMs: +Math.max(...ms[d]).toFixed(2), logBytes: Math.round(log[d] / ms[d].length) }));
  console.log("SAVE", table.padEnd(16), out.tables[table].map((r) => `${r.name.replace("tenx_", "")}: middle ${r.middleMs} mean ${r.meanMs} worst ${r.worstMs} ms, log ${r.logBytes} B`).join(" | "));
}
// The trigram indexes keep new entries in a waiting list; how long tidying it takes, all at once.
const last_ = dbs.at(-1); for (const r of (await last_.query("SELECT c.relname FROM pg_class c JOIN pg_am a ON a.oid = c.relam WHERE a.amname = 'gin' AND c.relname LIKE '%trgm%' ORDER BY 1")).rows) { const at = performance.now(); const p = (await last_.query("SELECT gin_clean_pending_list($1::regclass) AS pages", [r.relname])).rows[0].pages; console.log("TIDY", r.relname, `${p} pages in ${(performance.now() - at).toFixed(1)} ms`); }
console.log("SIZE", names.map((name, d) => `${name} ${(size[d] / 1048576).toFixed(1)} MB`).join(", "));
writeFileSync(`${RESULTS}/writes.json`, JSON.stringify(out, null, 1)); for (const c of dbs) await c.end();
