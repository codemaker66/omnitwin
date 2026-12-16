// Audit lab: plant one fault from .audit-lab/faults-here.json, in a file found by its folder and the start of its
// name (for a file whose name this folder's text does not spell out). From the repository root:
//   node .audit-lab/plant-here.mjs <fault id>
// The "from" text must be found exactly once in exactly one matching file, or nothing changes (exit 3). The step's
// clean-up puts the checkout back afterwards.
import fs from "node:fs";
import path from "node:path";

const id = process.argv[2];
const faults = JSON.parse(fs.readFileSync(".audit-lab/faults-here.json", "utf8"));
const fault = faults[id];
if (fault === undefined) { console.log(`plant-here: no fault named ${String(id)}`); process.exit(3); }
const files = fs.readdirSync(fault.dir).filter((name) => name.startsWith(fault.startsWith) && name.endsWith(fault.endsWith));
if (files.length !== 1) { console.log(`plant-here: ${id}: ${String(files.length)} files match in ${fault.dir}; nothing changed`); process.exit(3); }
const file = path.join(fault.dir, files[0]);
const text = fs.readFileSync(file, "utf8").split("\r\n").join("\n");
const at = text.indexOf(fault.from);
if (at < 0 || text.indexOf(fault.from, at + 1) >= 0) { console.log(`plant-here: ${id}: the text to change is ${at < 0 ? "not found" : "found more than once"}; nothing changed`); process.exit(3); }
fs.writeFileSync(file, text.slice(0, at) + fault.to + text.slice(at + fault.from.length));
console.log(`planted ${id}: ${fault.what} (${file})`);
