// Audit lab: are the notes two steps recorded the same?
//   node .audit-lab/same-notes.mjs <step label> <step label>
// Reads $LAB_OUT/notes/<label>.jsonl for each. Exit 0 when both exist, hold at least one note and are the same,
// line for line; otherwise prints both and exits 1.
import fs from "node:fs";

const [one, two] = process.argv.slice(2);
const read = (label) => {
  const file = `${process.env.LAB_OUT ?? "."}/notes/${label}.jsonl`;
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : null;
};
const a = read(one);
const b = read(two);
if (a === null || b === null || a.length === 0 || b.length === 0) {
  console.log(`Error: no notes to compare (${one}: ${a === null ? "no file" : String(a.length)}; ${two}: ${b === null ? "no file" : String(b.length)})`);
  process.exit(1);
}
const same = a.length === b.length && a.every((line, index) => line === b[index]);
console.log(`${one}: ${String(a.length)} note(s); ${two}: ${String(b.length)} note(s); ${same ? "the same, line for line" : "NOT the same"}`);
for (const line of a) console.log(`${one}: ${line}`);
if (!same) {
  for (const line of b) console.log(`${two}: ${line}`);
  console.log("Error: the two steps recorded different notes");
  process.exit(1);
}
