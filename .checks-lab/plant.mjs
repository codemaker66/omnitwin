// Bridge checks lab: plants one fault of faults.json in the checkout (run from the repository root).
//   node .checks-lab/plant.mjs <name>      Exit 0 when the text was found once and changed, 1 otherwise.
import { readFileSync, writeFileSync } from "node:fs";

const name = process.argv[2] ?? "";
const fault = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"))[name];
if (fault === undefined) { console.log(`${name} unclear: no fault of that name`); process.exit(1); }
const text = readFileSync(fault.file, "utf8");
const at = text.indexOf(fault.from);
if (at < 0 || text.indexOf(fault.from, at + 1) >= 0) { console.log(`${name} unclear: the text is ${at < 0 ? "not found" : "found more than once"}`); process.exit(1); }
writeFileSync(fault.file, text.slice(0, at) + fault.to + text.slice(at + fault.from.length));
console.log(`${name} planted in ${fault.file}`);
