// The price desk's advice: how long, how long everybody else waits meanwhile, and what it answers.  node advice.mjs --port=3624 --db=tenx_busy --label=today [--n=15] [--prof]
import { createHash } from "node:crypto"; import { mkdirSync, writeFileSync } from "node:fs";
import { RESULTS, args, ask, at, database, door, everything, middle, r1, rest } from "./paths.mjs";
const db = await database(args.db); const { list, team } = await everything(db); const by = (name) => list.find((r) => r.name === name);
const advice = by("price advice"); const small = by("who am I"); const diary = by("diary, a week"); const n = Number(args.n ?? 15);
const first = await ask(advice, team, { unpack: true });
if (first.status !== 200) { console.log(first.status, first.body?.toString("utf8").slice(0, 200)); process.exit(1); }
for (let i = 0; i < 4; i += 1) { await ask(advice, team); await ask(small, team); }
if (args.prof !== undefined) await door("/prof");
await door("/window"); const times = []; for (let i = 0; i < n; i += 1) times.push((await ask(advice, team)).ms); const w = await door("/window/end");
if (args.prof !== undefined) await door(`/prof/end?name=${args.db}-${args.label}-price-advice-x${n}`);
// Somebody else asks a light question, or for a week of the Diary, 25 ms after the manager opened the price desk.
const wait = async (row, busy) => { const t = []; for (let i = 0; i < n; i += 1) { const big = busy ? ask(advice, team) : null; if (busy) await rest(25); t.push((await ask(row, team)).ms); await big; await rest(20); } return { middle: r1(middle(t)), worst: r1(Math.max(...t)) }; };
await ask(diary, team); await ask(diary, team);
const others = { whoAlone: await wait(small, false), whoBeside: await wait(small, true), diaryAlone: await wait(diary, false), diaryBeside: await wait(diary, true) };
const { computedAt, ...answer } = JSON.parse(first.body.toString("utf8")).data;
const row = { db: args.db, label: args.label, first: r1(first.ms), middle: r1(middle(times)), slow: r1(at(times, 0.9)), worst: r1(Math.max(...times)), cpuMs: r1(w.cpuMs / n), blockMs: w.loopMaxMs,
  others, checked: answer.checked, total: answer.total, sales: answer.basis.acceptedQuoteLines, saidAt: computedAt.length,
  answer: createHash("sha256").update(JSON.stringify(answer)).digest("hex").slice(0, 16) };
mkdirSync(RESULTS, { recursive: true }); writeFileSync(`${RESULTS}/advice-${args.db}-${args.label}.json`, JSON.stringify(row, null, 1)); console.log(JSON.stringify(row));
await db.end(); process.exit(0);
