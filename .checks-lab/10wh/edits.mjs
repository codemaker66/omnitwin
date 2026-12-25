// A colleague who changes one booking every so many seconds, straight at the API. Made-up venue only.
//   node edits.mjs --db=tenx_... --port=3629 --every=60 --times=3 [--first=10]
import { createRequire } from "node:module";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { Client } = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`)("pg");
const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}` });
await db.connect();
const V = "7a000000-0000-4000-8000-000000000001";
const { rows: [b] } = await db.query("SELECT id, title FROM bookings WHERE venue_id = $1 AND kind = 'ink' AND starts_at > now() + interval '1 day' ORDER BY starts_at LIMIT 1", [V]);
const { rows: [who] } = await db.query("SELECT id, email FROM users WHERE venue_id = $1 AND role = 'admin' ORDER BY email DESC LIMIT 1", [V]);
await db.end();
const wait = (s) => new Promise((done) => { setTimeout(done, s * 1000); });
export const change = async (n) => { const a = await fetch(`http://127.0.0.1:${args.port}/bookings/${b.id}`, { method: "PATCH", headers: { authorization: `Bearer ${JSON.stringify({ id: who.id, email: who.email, name: "Made up", role: "admin", platformRole: "none", venueId: V })}`, "content-type": "application/json", "x-forwarded-for": "192.0.2.9" }, body: JSON.stringify({ title: `${b.title.slice(0, 50)} ${n}` }) }); return a.status; };
await wait(Number(args.first ?? 10));
for (let n = 1; n <= Number(args.times ?? 3); n += 1) { console.log(new Date().toISOString().slice(11, 19), "changed a booking:", await change(n)); if (n < Number(args.times ?? 3)) await wait(Number(args.every ?? 60)); }
