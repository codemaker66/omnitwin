// Planner checks lab: plants one fault of browser-faults.json in the checkout.
//   node .checks-lab/plant.mjs <name>
import { readFileSync, writeFileSync } from "node:fs";
const fault = JSON.parse(readFileSync(".checks-lab/browser-faults.json", "utf8"))[process.argv[2]];
if (fault === undefined) { console.log("no fault of that name"); process.exit(2); }
const text = readFileSync(fault.file, "utf8");
const parts = text.split(fault.from);
if (parts.length !== 2) { console.log(`the text to change is found ${String(parts.length - 1)} times`); process.exit(2); }
writeFileSync(fault.file, parts.join(fault.to));
console.log(`planted ${process.argv[2]} in ${fault.file}`);
