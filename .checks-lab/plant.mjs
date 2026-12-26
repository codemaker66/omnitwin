// Bridge checks lab: plants one fault of faults.json in the checkout (run from the repository root).
//   node .checks-lab/plant.mjs <name>      Exit 0 when every text was found once and changed, 1 otherwise.
// A fault is { "file", "from": "<exact text, found once>", "to" }, or { "edits": [ ...the same ] } made in their order.
// Nothing is written unless everything can be: a fault is planted whole or not at all.
import { readFileSync, writeFileSync } from "node:fs";

const name = process.argv[2] ?? "";
const fault = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"))[name];
if (fault === undefined) { console.log(`${name} unclear: no fault of that name`); process.exit(1); }
const texts = new Map();
for (const edit of fault.edits ?? [fault]) {
  const text = texts.get(edit.file) ?? readFileSync(edit.file, "utf8");
  // A file checked out with carriage returns is met with the same line endings.
  const ends = (part) => (text.includes("\r\n") ? part.replaceAll("\n", "\r\n") : part);
  const at = text.indexOf(ends(edit.from));
  if (at < 0 || text.indexOf(ends(edit.from), at + 1) >= 0) { console.log(`${name} unclear: a text is ${at < 0 ? "not found" : "found more than once"}`); process.exit(1); }
  texts.set(edit.file, text.slice(0, at) + ends(edit.to) + text.slice(at + ends(edit.from).length));
}
for (const [file, text] of texts) writeFileSync(file, text);
console.log(`${name} planted in ${[...texts.keys()].join(" and ")}`);
