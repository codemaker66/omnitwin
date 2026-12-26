// The presses put together: for each link, device and build the middle and worst of when its words can be seen, when the press arrives, and when what it leads to stands there; and the pairs.
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2], all = new Map();
for (const f of readdirSync(dir).filter((n) => /^visit-press-/u.test(n))) { const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); for (const r of j.rows) if (r.press !== undefined) { const k = `${r.visit}|${j.args.device}|${j.args.label.replace("press-", "")}`; if (!all.has(k)) all.set(k, []); all.get(k).push({ go: Number(j.args.go), ...r }); } }
const s = (l) => l.filter((x) => typeof x === "number").sort((a, b) => a - b), mid = (l) => s(l)[Math.floor(s(l).length / 2)], say = (l) => `${mid(l)} (${s(l)[0]} to ${s(l).at(-1)})`;
for (const visit of ["enquire", "login"]) for (const device of ["oldphone", "phone"]) {
  const was = all.get(`${visit}|${device}|before`) ?? [], is = all.get(`${visit}|${device}|after`) ?? [];
  for (const [v, rows] of [["before", was], ["after", is]]) console.log(`press ${visit} ${device} ${v} n${rows.length} | words half there ${say(rows.map((r) => r.press.half?.at))} | words there ${say(rows.map((r) => r.press.seen?.at))} | press arrives ${say(rows.map((r) => r.press.down?.at))} | click ${say(rows.map((r) => r.press.click?.at))}, on the standing screen in ${rows.filter((r) => r.press.click?.standing).length} | it stands there ${say(rows.map((r) => r.press.stands?.at))} at ${mid(rows.map((r) => r.press.stands?.top))} px | failed ${rows.filter((r) => r.failed).length}`);
  const apart = was.map((w) => [w, is.find((r) => r.go === w.go)]).filter(([, i]) => i !== undefined).map(([w, i]) => i.press.stands?.at - w.press.stands?.at).filter(Number.isFinite);
  console.log(`press ${visit} ${device}: what it leads to stands there, after less before, pair by pair: [${apart.join(" ")}]; middle ${mid(apart)}; later in ${apart.filter((x) => x > 0).length} of ${apart.length}`);
}
