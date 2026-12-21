// One line for each press: when the curtain lifted and went, when the press came, what it met, and whether the dialog opened.
import { readFileSync } from "node:fs";
const rows = [...readFileSync(process.argv[2], "utf8").matchAll(/RACE (\{.*\})\s*$/gm)].map((m) => JSON.parse(m[1]));
if (rows.length === 0) { console.log("NO PRESS WAS READ"); process.exit(1); }
const by = new Map();
for (const row of rows) {
  const phases = row.notes.filter((n) => n.press === undefined);
  const first = (want) => phases.find((n) => want(n.phase))?.t ?? null;
  const covered = first((p) => p.includes("curtain covering"));
  const lift = phases.find((n) => n.t > (covered ?? 0) && !n.phase.includes("curtain covering") && n.phase.includes("|pill"))?.t ?? null;
  const gone = phases.find((n) => n.t > (covered ?? 0) && n.phase.includes("curtain gone") && n.phase.includes("|pill"))?.t ?? null;
  const press = row.notes.find((n) => n.press === "pointerdown") ?? null;
  const inserted = first((p) => p.endsWith("|pill"));
  const margin = press === null || lift === null ? null : press.t - lift;
  console.log(`${row.way} #${row.repeat}: pill in page ${inserted}, lift ${lift}, gone ${gone}, press ${press?.t ?? "none"} (${margin === null ? "?" : `${margin >= 0 ? "+" : ""}${margin} after the lift`}) on ${press?.target ?? "-"} [${press?.phase ?? "-"}] -> ${row.opened ? "OPENED" : "NOTHING"}; show ${JSON.stringify(row.show)}`);
  const s = by.get(row.way) ?? { n: 0, opened: 0, underCover: 0, openedUnderCover: 0, lifts: [], margins: [], showOn: 0 };
  s.n += 1; if (row.opened) s.opened += 1;
  if (press?.phase.includes("curtain covering")) { s.underCover += 1; if (row.opened) s.openedUnderCover += 1; }
  if (lift !== null) s.lifts.push(lift); if (margin !== null) s.margins.push(margin);
  if (row.show.active || row.show.request || row.show.pressIsTheShows === true || row.before?.active || row.before?.request || row.before?.pressIsTheShows === true) s.showOn += 1;
  by.set(row.way, s);
}
const mid = (a) => { const b = [...a].sort((x, y) => x - y); return b.length === 0 ? "-" : `${b[0]} / ${b[Math.floor(b.length / 2)]} / ${b.at(-1)}`; };
for (const [way, s] of by) console.log(`SUM ${way}: ${s.n} presses, ${s.opened} opened; ${s.underCover} met the curtain, of which ${s.openedUnderCover} opened; a show on in ${s.showOn}; lift ms ${mid(s.lifts)}; press after lift ms ${mid(s.margins)} (least / middle / most)`);
