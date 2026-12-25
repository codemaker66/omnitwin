// Client files compared whole, before and after: people, users and leads, the busiest and the awkward ones. --a= --b= --db= --limit=
import { writeFileSync } from "node:fs";
import { args, ask, connect, end, RESULTS, teamOf } from "./lib.mjs";
const db = await connect(args.db); const team = await teamOf(db);
const ids = (await db.query(`SELECT kind, id FROM (
  SELECT 'contact' AS kind, tenx.id('oddcontact1', n) AS id FROM generate_series(1, 51) n UNION ALL SELECT 'user', tenx.id('odduser', n) FROM generate_series(1, 51) n UNION ALL SELECT 'lead', tenx.id('oddlead', n) FROM generate_series(1, 51) n
  UNION ALL SELECT 'contact', tenx.id('contact1', n) FROM generate_series(1, 60) n UNION ALL SELECT 'user', tenx.id('client1', n) FROM generate_series(1, 40) n UNION ALL SELECT 'lead', tenx.id('lead1', n) FROM generate_series(1, 40) n) x`)).rows;
await db.end();
const queue = [...ids]; let same = 0, bytes = 0; const differ = [], statuses = {}; const until = performance.now() + Number(args.limit ?? 120) * 1000;
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length > 0 && performance.now() < until) { const one = queue.shift(); const path = `/clients/file/${one.kind}/${one.id}`;
  const x = await ask(Number(args.a), path, team), y = await ask(Number(args.b), path, team); statuses[`${x.status}/${y.status}`] = (statuses[`${x.status}/${y.status}`] ?? 0) + 1; bytes += x.body.length;
  if (x.status === y.status && x.body === y.body) same += 1; else differ.push({ ...one, at: [...x.body].findIndex((c, i) => c !== y.body[i]), x: x.body.slice(0, 200), y: y.body.slice(0, 200) }); } }));
const row = { what: "files", asked: ids.length - queue.length, of: ids.length, same, differ: differ.length, statuses, bytes };
console.log("EQUAL", JSON.stringify(row)); for (const d of differ.slice(0, 5)) console.log("  DIFFERS", JSON.stringify(d).slice(0, 600)); writeFileSync(`${RESULTS}/equal-files-${args.label}.json`, JSON.stringify({ row, differ }, null, 1)); end();
if (differ.length > 0 || row.asked < row.of) process.exitCode = 1;
