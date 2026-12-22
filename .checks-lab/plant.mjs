// Bridge checks lab: plants one fault of faults.json in the checkout (run from the repository root).
//   node .checks-lab/plant.mjs <name>      Exit 0 when the text was found once and changed, 1 otherwise.
// A fault is { "file", "from": "<exact text, found once>", "to" }. One that also names
// "create": { "file", "text" } writes that new file as well: a scratch migration beside its journal entry.
// Nothing is written unless everything can be: a fault is planted whole or not at all.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const name = process.argv[2] ?? "";
const fault = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"))[name];
if (fault === undefined) { console.log(`${name} unclear: no fault of that name`); process.exit(1); }
const text = readFileSync(fault.file, "utf8");
// A file checked out with carriage returns is met with the same line endings.
const ends = (part) => (text.includes("\r\n") ? part.replaceAll("\n", "\r\n") : part);
const from = ends(fault.from);
const at = text.indexOf(from);
if (at < 0 || text.indexOf(from, at + 1) >= 0) { console.log(`${name} unclear: the text is ${at < 0 ? "not found" : "found more than once"}`); process.exit(1); }
if (fault.create !== undefined && existsSync(fault.create.file)) { console.log(`${name} unclear: ${fault.create.file} is already there`); process.exit(1); }
writeFileSync(fault.file, text.slice(0, at) + ends(fault.to) + text.slice(at + from.length));
if (fault.create !== undefined) writeFileSync(fault.create.file, fault.create.text);
console.log(`${name} planted in ${fault.file}${fault.create === undefined ? "" : ` and ${fault.create.file}`}`);
