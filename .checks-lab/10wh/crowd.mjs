// Ten people searching at once with somebody else opening a page meanwhile; and one person typing nine letters. --variants as clocks.mjs  --window=1500
// The other pages are opened every 100 ms for the same time on each variant, answered or not: were each sent only after the last one's answer, the quicker variant would show little but its first.
import { writeFileSync } from "node:fs";
import { args, ask, connect, end, RESULTS, search, spread, teamOf, V } from "./lib.mjs";
const variants = args.variants.split(",").map((v) => { const [name, port, database] = v.split(":"); return { name, port: Number(port), database }; });
const ten = ["Smith", "Fiona", "Campbell", "MacDonald", "07700900412", "Hamilton", "Hendersen", "Robertson", "Stewart", "Graham"]; const word = "Hendersen"; const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
for (let round = 0; round < Number(args.rounds ?? 2); round += 1) for (const v of round % 2 === 0 ? variants : [...variants].reverse()) {
  v.team ??= await (async () => { const db = await connect(v.database); const t = await teamOf(db); await db.end(); return t; })();
  await ask(v.port, search("Ross"), v.team); const pages = []; const start = performance.now();
  const beside = (async () => { for (let n = 0; n * 100 < Number(args.window ?? 1500); n += 1) { await pause(Math.max(0, start + n * 100 - performance.now())); pages.push(ask(v.port, `/venues/${V}/spaces`, v.team)); } })();
  const all = await Promise.all(ten.map((q) => ask(v.port, search(q), v.team))); await beside; const others = await Promise.all(pages); await pause(500);
  const typed = []; for (let n = 2; n <= word.length; n += 1) { const at = performance.now(); typed.push(ask(v.port, search(word.slice(0, n)), v.team).then((a) => ({ ...a, sent: at }))); await pause(300); }
  const last = (await Promise.all(typed)).at(-1);
  out.push({ variant: v.name, round, ten: spread(all.map((a) => a.ms)), refused: all.filter((a) => a.status !== 200).length, someoneElse: { pages: others.length, first: Math.round(others[0].ms), mean: Math.round(others.reduce((s, a) => s + a.ms, 0) / others.length), over100: others.filter((a) => a.ms > 100).length, ...spread(others.map((a) => a.ms)) }, someoneElseRefused: others.filter((a) => a.status !== 200).length, typingLastAnswer: Math.round(last.ms), typingRefused: (await Promise.all(typed)).filter((a) => a.status !== 200).length });
  console.log(args.label, JSON.stringify(out.at(-1)));
}
writeFileSync(`${RESULTS}/crowd-${args.label}.json`, JSON.stringify(out, null, 1)); end();
