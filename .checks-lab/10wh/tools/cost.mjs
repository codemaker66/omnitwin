// Processor per request, and the longest time that one request keeps everybody else waiting.
//   node cost.mjs --port=3624 --db=tenx_huge --label=huge [--n=12] [--only=part of a name] [--prof=name,name] [--first]
// For each address: one go thrown away (its time is kept as "first"), then n goes one after the other. Middle and worst time; processor time of the server per go;
// the longest block of its loop in any go; the database's own time; the answer's size.
import { writeFileSync } from "node:fs";
import { RESULTS, args, ask, at, database, door, everything, middle, r1, rest } from "./paths.mjs";

const db = await database(args.db);
const { list, team } = await everything(db);
const n = Number(args.n ?? 12);
const wanted = list.filter(({ name }) => args.only === undefined || args.only.split("|").some((w) => name.includes(w)));
const rows = [];
await Promise.all(Array.from({ length: 10 }, () => ask({ path: "/health/db", as: null }, team)));
for (const row of wanted) {
  if (row.path.includes("null")) continue;
  try {
    await door("/window");
    const first = await ask(row, team, { unpack: true });
    const firstWindow = await door("/window/end");
    if (first.status !== 200) { console.log(`${row.name.padEnd(28)} ${first.status} ${first.body?.toString("utf8").slice(0, 140)}`); rows.push({ name: row.name, status: first.status }); continue; }
    const goes = first.ms > 2500 ? 2 : Math.max(3, Math.min(n, Math.ceil(8000 / first.ms)));
    // Let it settle: compiled code matters more than its first run. The settling goes are not counted.
    for (let i = 0; i < Math.min(goes - 1, 5) && first.ms < 2500; i += 1) await ask(row, team);
    await db.query("SELECT pg_stat_statements_reset()");
    if (args.prof !== undefined && (args.prof === "yes" || args.prof.split("|").some((w) => row.name.includes(w)))) await door("/prof");
    await door("/window");
    const times = [];
    for (let i = 0; i < goes; i += 1) times.push((await ask(row, team)).ms);
    const w = await door("/window/end");
    if (args.prof !== undefined && (args.prof === "yes" || args.prof.split("|").some((p) => row.name.includes(p)))) await door(`/prof/end?name=${encodeURIComponent(`${args.label}-${row.name.replaceAll(/[^a-z0-9]+/giu, "-")}-x${goes}`)}`);
    const st = (await db.query("SELECT sum(calls)::int AS calls, sum(total_exec_time) AS ms FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%' AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())")).rows[0];
    const out = { name: row.name, status: 200, goes, ms: r1(middle(times)), worst: r1(Math.max(...times)), firstMs: r1(first.ms), firstBlockMs: firstWindow.loopMaxMs, cpuMs: r1(w.cpuMs / goes), blockMs: w.loopMaxMs, dbMs: r1((st.ms ?? 0) / goes), statements: r1((st.calls ?? 0) / goes), kB: r1(first.size / 1024), wireKB: r1(first.wire / 1024), gcMs: r1(w.gc.ms / goes) };
    rows.push(out);
    console.log(`${row.name.padEnd(28)} ${String(out.ms).padStart(7)} ms worst ${String(out.worst).padStart(7)} | first ${String(out.firstMs).padStart(7)} (block ${String(out.firstBlockMs).padStart(6)}) | cpu ${String(out.cpuMs).padStart(6)} ms, longest block ${String(out.blockMs).padStart(6)} ms, gc ${String(out.gcMs).padStart(5)} | db ${String(out.dbMs).padStart(7)} ms in ${String(out.statements).padStart(4)} | ${String(out.kB).padStart(7)} kB (${out.wireKB})`);
  } catch (error) { console.log(`${row.name.padEnd(28)} FAILED ${error?.message ?? error}`); rows.push({ name: row.name, error: String(error?.message ?? error) }); await rest(200); }
}
const good = rows.filter((r) => r.cpuMs !== undefined);
console.log(`\n${good.length} addresses; processor per request: middle ${middle(good.map((r) => r.cpuMs))} ms, slow end (90th) ${at(good.map((r) => r.cpuMs), 0.9)} ms`);
console.log(`block over 50 ms: ${good.filter((r) => r.blockMs > 50).map((r) => `${r.name} ${r.blockMs}`).join("; ") || "none"}`);
console.log(`block over 50 ms on the first go: ${good.filter((r) => r.firstBlockMs > 50).map((r) => `${r.name} ${r.firstBlockMs}`).join("; ") || "none"}`);
writeFileSync(`${RESULTS}/cost-${args.label ?? "run"}.json`, JSON.stringify(rows, null, 1));
await db.end();
process.exit(0);
