// Audit lab: change one place (or a few) in the job's own checkout, as .audit-lab/faults.json describes.
//   node .audit-lab/plant.mjs <fault id>
// faults.json: { "<id>": { "what": "<what it breaks, in plain words>", "edits": [ { "file": "<path from the
// repository root>", "from": "<exact text, found once>", "to": "<the text to put in its place>" } ] } }
// Every "from" must be found exactly once in its file, or nothing is changed and the step is void (exit 3).
// The chain puts the checkout back afterwards (git checkout -- .).
import fs from "node:fs";

const id = process.argv[2];
const faults = JSON.parse(fs.readFileSync(".audit-lab/faults.json", "utf8"));
const fault = faults[id];
if (fault === undefined) { console.log(`plant: no fault named ${String(id)}`); process.exit(3); }
const lf = (text) => text.split("\r\n").join("\n");
// Edits are applied in order, each to the text the one before it left, so two edits to one file both stand.
const texts = new Map();
for (const edit of fault.edits) {
  const text = texts.get(edit.file) ?? lf(fs.readFileSync(edit.file, "utf8"));
  const from = lf(edit.from);
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + 1) >= 0) {
    console.log(`plant: ${id}: the text to change is ${at < 0 ? "not found" : "found more than once"} in ${edit.file}; nothing changed`);
    process.exit(3);
  }
  texts.set(edit.file, text.slice(0, at) + lf(edit.to) + text.slice(at + from.length));
}
for (const [file, next] of texts) fs.writeFileSync(file, next);
console.log(`planted ${id}: ${fault.what} (${[...texts.keys()].join(", ")})`);
