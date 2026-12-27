// Puts the single goes together: node sum.mjs <results folder> [part of a name]. One line per label, device and visit: middle and worst of each thing, and the goes themselves for the two that matter.
// THE GATE, "usable no later than before", fixed on 25 December at 08:50 UTC, before any go of the finished change: six cells, first and second visit on the old phone, the phone and in the
// office; seven goes each, before and after in turns; the difference is taken pair by pair (go 1 with go 1, and so on). A cell PASSES when the middle of its seven differences is no more than
// 5 % of that cell's middle "before", and no more than five of the seven pairs are later. All six must pass. A cell with a go missing does not pass. The rule is not moved afterwards.
import { readFileSync, readdirSync } from "node:fs";
const [dir, part = ""] = process.argv.slice(2);
const all = new Map();
for (const name of readdirSync(dir).filter((n) => /^visit-.*\.json$/u.test(n) && n.includes(part))) {
  const j = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
  for (const r of j.rows) { r.go = Number(j.args.go); const k = `${j.args.label} ${j.args.device} ${r.visit}`; if (!all.has(k)) all.set(k, []); all.get(k).push(r); }
}
const CELLS = ["oldphone", "phone", "office"].flatMap((d) => ["first", "again"].map((v) => [d, v]));
const sorted = (l) => l.filter((x) => typeof x === "number").sort((a, b) => a - b);
const mid = (l) => { const s = sorted(l); return s.length ? s[Math.floor(s.length / 2)] : "-"; };
const max = (l) => { const s = sorted(l); return s.length ? s[s.length - 1] : "-"; };
for (const [k, rows] of [...all].sort()) {
  const v = (f) => `${mid(rows.map(f))}/${max(rows.map(f))}`;
  console.log(`${k.padEnd(34)} n${rows.length} | paint ${v((r) => r.firstPaint)} | words ${v((r) => r.ready)} [${sorted(rows.map((r) => r.ready)).join(" ")}] | more ${v((r) => r.more)} [${sorted(rows.map((r) => r.more)).join(" ")}] | largest ${v((r) => r.largest?.at)} | type ${v((r) => r.type)} | alive ${v((r) => r.alive)} lost ${v((r) => r.lost)} | shift ${mid(rows.map((r) => r.shift))} | blocked ${v((r) => r.blocked)} script ${mid(rows.map((r) => r.scriptMs))} | ${mid(rows.map((r) => r.requests))} files ${mid(rows.map((r) => r.kb))} kB${rows.some((r) => r.failed) ? ` FAILED ${rows.filter((r) => r.failed).length}: ${rows.find((r) => r.failed).failed}` : ""}`);
}
// All times are the page's own; so: how long after the visit was begun, by the machine's clock, did the page's clock begin?
for (const label of ["before", "after"]) { const gaps = [...all].filter(([k]) => k.startsWith(`${label} `)).flatMap(([, rows]) => rows.map((r) => r.clock)); console.log(`CLOCK ${label}: the page's clock begins ${mid(gaps)} ms after the visit is begun (${sorted(gaps)[0]} to ${max(gaps)}, ${gaps.length} visits)`); }
const signed = (n) => `${n > 0 ? "+" : ""}${Math.round(n)}`;
let passed = 0;
for (const [d, visit] of CELLS) {
  const go = (label, n) => (all.get(`${label} ${d} ${visit}`) ?? []).find((r) => r.go === n)?.alive;
  const pairs = [1, 2, 3, 4, 5, 6, 7].map((n) => [go("before", n), go("after", n)]).filter(([b, a]) => typeof b === "number" && typeof a === "number");
  const apart = pairs.map(([b, a]) => a - b), later = apart.filter((x) => x > 0).length, was = mid(pairs.map(([b]) => b)), middle = mid(apart), room = 0.05 * was;
  const good = pairs.length === 7 && middle <= room && later <= 5; if (good) passed += 1;
  console.log(`GATE ${d} ${visit} visit: usable, after less before, pair by pair: [${apart.map(signed).join(" ")}] ms; middle ${pairs.length ? signed(middle) : "-"}, allowed ${pairs.length ? signed(room) : "-"} (5 % of ${was}); later in ${later} of ${pairs.length}: ${good ? "PASSES" : "DOES NOT PASS"}`);
}
console.log(`GATE in all: ${passed} of ${CELLS.length} cells pass`);
