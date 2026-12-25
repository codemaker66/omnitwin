// Every row of every table of two databases, compared by content: what one pass left against what the other left. A third, never touched, says what each of them changed.
//   cd packages/api && node <this> --origin=<db> --a=<db> --b=<db> --since=<ISO time before the first pass>
// What a pass makes up itself cannot be equal and is written as such: an id that the untouched copy does not hold anywhere (U), a time after --since (T).
import { resolve } from "node:path"; import { createRequire } from "node:module";
const pg = createRequire(resolve(process.cwd(), "package.json"))("pg"); const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const since = new Date(arg("since")).getTime(); const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g; const TIME = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|\+00|Z)/g;
const open = async (database) => { const c = new pg.Client({ host: "127.0.0.1", port: Number(process.env.PGPORT), user: "postgres", password: process.env.PGPASSWORD, database }); await c.connect(); await c.query("set timezone = 'UTC'"); return c; };
const [o, a, b] = await Promise.all([open(arg("origin")), open(arg("a")), open(arg("b"))]);
const tables = (await o.query("select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition order by 1")).rows.map((r) => r.t);
const rows = async (c, t) => (await c.query(`select to_jsonb(x)::text as r from "${t}" as x`)).rows.map((r) => r.r);
const known = new Set(); const first = new Map();
for (const t of tables) { const all = await rows(o, t); first.set(t, all); for (const r of all) for (const id of r.match(ID) ?? []) known.add(id); }
let made = 0; const plain = (r) => r.replace(ID, (id) => (known.has(id) ? id : (made += 1, "U"))).replace(TIME, (at) => (new Date(at.replace(" ", "T")).getTime() >= since ? "T" : at));
const count = (list) => { const m = new Map(); for (const r of list) m.set(r, (m.get(r) ?? 0) + 1); return m; };
const beyond = (x, y) => { let n = 0; const only = []; for (const [r, k] of x) { const d = k - (y.get(r) ?? 0); if (d > 0) { n += d; if (only.length < 2) only.push(r.slice(0, 300)); } } return { n, only }; };
let total = 0; let differ = 0; const touched = [];
for (const t of tables) {
  const [oo, aa, bb] = [count(first.get(t).map(plain)), count((await rows(a, t)).map(plain)), count((await rows(b, t)).map(plain))];
  const sum = (m) => [...m.values()].reduce((x, y) => x + y, 0); total += sum(aa);
  const [x, y] = [beyond(aa, bb), beyond(bb, aa)]; differ += x.n + y.n;
  if (x.n + y.n > 0) console.log(`DIFFERENT ${t}: ${x.n} rows only before, ${y.n} only after\n  ${x.only.join("\n  ")}\n  ${y.only.join("\n  ")}`);
  const [gone, came] = [beyond(oo, bb).n, beyond(bb, oo).n]; if (gone + came > 0) touched.push(`${t} ${sum(oo)} -> ${sum(bb)} (${gone} rows gone or changed, ${came} new or changed)`);
}
console.log(`TABLES ${arg("a")} against ${arg("b")}: ${tables.length} tables, ${total} rows left by the old one, ${differ} rows differ; ids and times a pass made itself: ${made}`);
console.log(`  what the pass touched, in ${touched.length} tables: ${touched.join("; ") || "nothing"}`);
await Promise.all([o.end(), a.end(), b.end()]); process.exit(differ === 0 ? 0 : 1);
