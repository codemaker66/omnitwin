// Memory after thousands of requests, and with ten large documents at once.  node memory.mjs --port=3624 --db=tenx_huge --label=memory [--n=2000]
import { writeFileSync } from "node:fs";
import { RESULTS, args, ask, database, door, everything, rest } from "./paths.mjs";
const db = await database(args.db);
const { list, team } = await everything(db);
const by = (name) => list.find((r) => r.name === name);
const usable = [];
for (const row of list) { if (row.path.includes("null") || row.path.startsWith("/health")) continue; const a = await ask(row, team).catch(() => null); if (a?.status === 200 && a.ms < 700) usable.push(row); }
const rows = []; const note = async (what) => { const m = (await door("/")).memory; await rest(1500); const g = (await door("/gc")).memory; rows.push({ what, rss: m.rss, heap: m.heapUsed, rssAfterGc: g.rss, heapAfterGc: g.heapUsed, external: g.external }); console.log(`${what.padEnd(34)} held ${String(m.rss).padStart(6)} MB, in use ${String(m.heapUsed).padStart(6)} | after a clean-up: held ${String(g.rss).padStart(6)}, in use ${String(g.heapUsed).padStart(6)}`); };
console.log(`${usable.length} addresses in the mix`);
await note("after one of each");
const many = async (total, width, pick) => { let i = 0; let bad = 0; await Promise.all(Array.from({ length: width }, async () => { while (i < total) { const row = pick(i); i += 1; const a = await ask(row, team).catch(() => null); if (a?.status !== 200) bad += 1; } })); return bad; };
const n = Number(args.n ?? 2000);
for (let round = 1; round <= 4; round += 1) { const bad = await many(n, 8, (i) => usable[(i * 7 + round) % usable.length]); await note(`after ${round * n} mixed requests${bad > 0 ? ` (${bad} refused)` : ""}`); }
for (const [name, k] of [["event sheet PDF", 10], ["public: plan PDF", 10], ["diary, a year", 10], ["plan", 10]]) {
  if (by(name) === undefined) continue;
  await door("/gc"); await door("/peak"); const began = performance.now(); await door("/window");
  const answers = await Promise.all(Array.from({ length: k }, () => ask(by(name), team).catch((e) => ({ status: String(e) }))));
  const w = await door("/window/end"); const p = await door("/peak/end");
  console.log(`${k} x ${name} at once: ${Math.round(performance.now() - began)} ms, peak ${p.peakMb} MB, longest block ${w.loopMaxMs} ms, answers ${answers.map((a) => a.status).join(" ")}`); rows.push({ what: `${k} x ${name}`, ...p, block: w.loopMaxMs });
}
writeFileSync(`${RESULTS}/memory-${args.label ?? "run"}.json`, JSON.stringify(rows, null, 1));
await db.end(); process.exit(0);
