// Each address on each variant, turn about. --variants=name:port:database,...  --what=words|few|lookups  --rounds=5 --label=
// The first variant is today's: each other one is held to it, word by word. A middle later than 95 of 100 of today's goes is slower beyond the spread, and fails the run.
import { writeFileSync } from "node:fs";
import { args, ask, connect, end, RESULTS, search, spread, teamOf } from "./lib.mjs";
const variants = args.variants.split(",").map((v) => { const [name, port, database] = v.split(":"); return { name, port: Number(port), database }; });
for (const v of variants) { v.db = await connect(v.database); v.team = await teamOf(v.db); }
const db = variants[0].db; const id = async (kind, n) => (await db.query("SELECT tenx.id($1, $2) id", [`${kind}1`, n])).rows[0].id;
const lists = {
  words: ["Smith", "Fiona MacDonald", "07700900412", "0770090", "on", "an", "ing", "zx", "Zzyzx", "example.test"].map((q) => [{ zx: "zx (nobody)", Zzyzx: "Zzyzx (nobody)", "example.test": "example.test (nearly all)" }[q] ?? q, search(q)]),
  few: ["Smith", "Fiona MacDonald", "07700900412", "an", "zx"].map((q) => [q, search(q)]),
  lookups: [["clients, recent", "/clients/recent"], ["clients, upcoming", "/clients/upcoming"], ["file, busiest person", `/clients/file/contact/${await id("contact", 1)}`], ["file, a person", `/clients/file/contact/${await id("contact", 77)}`],
    ["file, a user", `/clients/file/user/${await id("client", 11)}`], ["file, a lead", `/clients/file/lead/${await id("lead", 5)}`], ["user profile", `/clients/${await id("client", 11)}/profile`], ["lead profile", `/clients/leads/${await id("lead", 5)}/profile`],
    ["contact profile", `/clients/contacts/${await id("contact", 77)}/profile`], ["people search Smith", "/people/search?q=Smith"], ["people search phone", "/people/search?q=07700900412"], ["person", `/people/${await id("contact", 77)}`], ["person's doubles", `/people/${await id("contact", 77)}/duplicates`], ["organisation", `/people/organisations/${await id("account", 7)}`]],
};
const out = []; let slower = 0;
async function measure(name, path, rounds) {
  const goes = Object.fromEntries(variants.map((v) => [v.name, []])); const notes = {};
  for (let round = -1; round < rounds; round += 1) for (const v of round % 2 === 0 ? variants : [...variants].reverse()) {
    if (round >= 0) await v.db.query("SELECT pg_stat_statements_reset(0, (SELECT oid FROM pg_database WHERE datname = current_database()), 0)");
    const a = await ask(v.port, path, v.team); if (round < 0) continue;
    const s = (await v.db.query(`SELECT coalesce(sum(calls),0)::int n, coalesce(sum(total_exec_time),0)::float8 ms, coalesce(sum(jit_functions),0)::int functions, coalesce(sum(jit_generation_time + jit_inlining_time + jit_optimization_time + jit_emission_time),0)::float8 jit
      FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%' AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rows[0];
    goes[v.name].push({ ms: a.ms, status: a.status, size: a.body.length, statements: s.n, dbMs: s.ms, jitMs: s.jit, functions: s.functions }); if (a.status !== 200) notes[v.name] = a.body.slice(0, 120);
  }
  return variants.map((v) => { const g = goes[v.name]; const last = g.at(-1); const row = { what: name, variant: v.name, status: last.status, goes: g.length, ...spread(g.map((x) => x.ms)), statements: last.statements, dbMs: spread(g.map((x) => x.dbMs)).middle, jitMs: spread(g.map((x) => x.jitMs)).middle, functions: last.functions, size: last.size, note: notes[v.name] };
    out.push(row); console.log(`${args.label.padEnd(10)} ${name.padEnd(26)} ${v.name.padEnd(8)} ${row.status} ${String(row.middle).padStart(6)} ms (${row.least} to ${row.worst}, 95 of 100 within ${row.most95}, ${row.goes} goes)  statements ${String(row.statements).padStart(3)}  database ${String(row.dbMs).padStart(5)} ms, of it compiling ${row.jitMs}  ${row.note ?? ""}`); return row; });
}
// Held to today's: later than 95 of 100 of today's goes, and by more than a twentieth, is slower beyond the spread. Such a one is measured again with three times the goes, and that second answer counts.
const beyond = (was, now) => now.status !== was.status || (now.middle > was.most95 && now.middle > was.middle * 1.05);
for (const [name, path] of lists[args.what]) {
  let rows = await measure(name, path, Number(args.rounds ?? 5));
  if (rows.slice(1).some((now) => beyond(rows[0], now))) { console.log(`AGAIN ${args.label} ${name}: slower beyond the spread at first, so three times the goes`); rows = await measure(name, path, Number(args.rounds ?? 5) * 3); }
  const [was, ...rest] = rows; for (const now of rest) { const bad = beyond(was, now); if (bad) slower += 1;
    console.log(`HELD ${args.label} ${name.padEnd(26)} ${was.middle} to ${now.middle} ms, ${(was.middle / now.middle).toFixed(1)} times; 95 of 100: ${was.most95} to ${now.most95}; statements ${was.statements} to ${now.statements}: ${bad ? "SLOWER, beyond the spread" : now.middle > was.middle ? "slower, within the spread" : "not slower"}`); }
}
if (slower > 0) process.exitCode = 1;
writeFileSync(`${RESULTS}/clocks-${args.label}-${args.what}.json`, JSON.stringify(out, null, 1));
for (const v of variants) await v.db.end(); end();
