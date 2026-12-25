// Whole answers of every search, two versions side by side. --a=port --b=port --db= --who=admin|floor|sales|platform --what=clients|people --limit=seconds --random=<how many more, made from the venue's own texts> --seed=
import { writeFileSync } from "node:fs";
import { args, ask, connect, end, RESULTS, teamOf } from "./lib.mjs";
import { searches as fixed } from "./searches.mjs"; import { made } from "./made.mjs";
const db = await connect(args.db); const team = await teamOf(db); const second = (await db.query("SELECT tenx.id('venue', 2) AS id")).rows[0].id; const searches = [...new Set([...fixed, ...await made(db, Number(args.random ?? 0), Number(args.seed ?? 1))])]; await db.end();
const as = { admin: {}, floor: { role: "hallkeeper" }, sales: { role: "sales" }, platform: { platformRole: "admin", venueId: null }, other: { venueId: second } }[args.who];
const queue = [...searches]; let same = 0, rows = 0, empty = 0; const differ = [], statuses = {}; const until = performance.now() + Number(args.limit ?? 240) * 1000;
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length > 0 && performance.now() < until) { const q = queue.shift(); const path = `/${args.what ?? "clients"}/search?q=${encodeURIComponent(q)}`;
  const x = await ask(Number(args.a), path, team, as); const y = await ask(Number(args.b), path, team, as); statuses[`${x.status}/${y.status}`] = (statuses[`${x.status}/${y.status}`] ?? 0) + 1;
  if (x.status === 200) { const n = Object.values(JSON.parse(x.body).data).reduce((s, l) => s + (Array.isArray(l) ? l.length : 0), 0); rows += n; if (n === 0) empty += 1; }
  if (x.status === y.status && x.body === y.body) same += 1; else differ.push({ q, at: [...x.body].findIndex((c, i) => c !== y.body[i]), x: x.body.slice(0, 200), y: y.body.slice(0, 200) }); } }));
const row = { label: args.label, who: args.who, what: args.what ?? "clients", asked: searches.length - queue.length, of: searches.length, same, differ: differ.length, emptyAnswers: empty, rowsCompared: rows, statuses };
console.log("EQUAL", JSON.stringify(row)); for (const d of differ.slice(0, 5)) console.log("  DIFFERS", JSON.stringify(d).slice(0, 600)); writeFileSync(`${RESULTS}/equal-${args.label}-${args.who}-${args.what ?? "clients"}.json`, JSON.stringify({ row, differ }, null, 1)); end();
if (differ.length > 0 || row.asked < row.of) process.exitCode = 1;
