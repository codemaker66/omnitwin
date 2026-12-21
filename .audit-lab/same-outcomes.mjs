// Sets the outcomes of the generated sessions played with the stand-in as it was before its seams beside the same sessions played
// with the seams: every outcome of every family must be the same, in the same order.
//   node .audit-lab/same-outcomes.mjs <before name> <after name>
// Each name is the variant of a run; its three families wrote their outcomes, one JSON line each, under the folder LAB_OUT names.
import fs from "node:fs";

const [before, after] = process.argv.slice(2);
const out = process.env.LAB_OUT;
if (!before || !after || !out) { console.log("usage: node .audit-lab/same-outcomes.mjs <before name> <after name>  (with LAB_OUT set)"); process.exit(2); }
const FAMILIES = ["", "-outside-the-room", "-wide"];
let compared = 0, differing = 0, missing = 0;
for (const family of FAMILIES) {
  const read = (name) => {
    const file = `${out}/notes/identity-sessions-${name}${family}.jsonl`;
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((line) => line.trim().length > 0) : null;
  };
  const one = read(before), other = read(after);
  if (one === null || other === null) { console.log(`family "${family || "main"}": ${one === null ? before : after} wrote no outcomes`); missing += 1; continue; }
  if (one.length !== other.length) { console.log(`family "${family || "main"}": ${one.length} outcomes before, ${other.length} after`); differing += 1; continue; }
  if (one.length === 0) { console.log(`family "${family || "main"}": no outcomes at all`); missing += 1; continue; }
  let first = -1;
  one.forEach((line, at) => { if (first < 0 && line !== other[at]) first = at; });
  compared += one.length;
  if (first >= 0) {
    differing += 1;
    const a = JSON.parse(one[first]), b = JSON.parse(other[first]);
    const keys = Object.keys({ ...a, ...b }).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
    console.log(`family "${family || "main"}": outcome ${first + 1} (seed ${a.seed}, ${a.ground}) differs in ${keys.join(", ")}`);
  } else {
    console.log(`family "${family || "main"}": ${one.length} outcomes, all the same`);
  }
}
console.log(`outcomes compared ${compared}; families differing ${differing}; families with nothing to compare ${missing}`);
process.exit(differing === 0 && missing === 0 && compared > 0 ? 0 : 1);
