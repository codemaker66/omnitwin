// The rule fixed before the measurement: in no cell more refusals, or more pages left on old data, than before. node crowd-gate.mjs <folder> <cell>...
import { existsSync, readFileSync } from "node:fs";
const [folder, ...cells] = process.argv.slice(2); let bad = 0; const read = (cell, when) => { const file = `${folder}/crowd-${cell}_${when}.json`; return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null; };
const words = { l: "one login", n: "a login each" }; const STEPS = { release: "release and one change", "release 2": "second release and one change", edit: "two changes, calm" };
console.log("| office | what happens | requests refused, before | after | lines or their sign-ins refused, before | after | pages on old data, before | after |\n|---|---|---|---|---|---|---|---|");
for (const cell of cells) {
  const [before, after] = [read(cell, "before"), read(cell, "after")]; const name = `${words[cell[0]]}, ${/\d+/u.exec(cell)[0]} computers${cell.endsWith("now") ? ", in the first moment" : ""}`;
  if (before === null || after === null) { console.log(`GATE ${name}: ${before === null ? "before" : "after"} brought no result`); bad += 1; continue; }
  for (const [when, r] of [["before", before], ["after", after]]) if (r.fell) { console.log(`GATE ${name}, ${when}: ${r.fell}`); bad += 1; }
  for (const [step, said] of Object.entries(STEPS)) {
    const [b, a] = [before.steps[step], after.steps[step]]; if (b === undefined && a === undefined) continue; if (b === undefined || a === undefined) { console.log(`GATE ${name}, ${said}: ${b === undefined ? "before" : "after"} brought no result`); bad += 1; continue; } const lines = (s) => s.liveRefused + s.signInRefused;
    console.log(`| ${name} | ${said} | ${b.refused429} of ${b.asks} | ${a.refused429} of ${a.asks} | ${lines(b)} of ${b.liveAttempts} | ${lines(a)} of ${a.liveAttempts} | ${b.pagesLeftBehind} | ${a.pagesLeftBehind} |`);
    if (a.refused429 > b.refused429 || lines(a) > lines(b) || a.pagesLeftBehind > b.pagesLeftBehind) { console.log(`GATE ${name}, ${said}: WORSE than before`); bad += 1; }
    const others = (s) => Object.values(s.others ?? {}).filter((status) => status !== 200).length; if (others(a) > others(b)) { console.log(`GATE ${name}, ${said}: colleagues ${JSON.stringify(b.others)} before, ${JSON.stringify(a.others)} after`); bad += 1; }
  }
}
console.log(bad === 0 ? "GATE crowd: met in every cell" : `GATE crowd: NOT met, ${bad}`); process.exit(bad === 0 ? 0 : 1);
