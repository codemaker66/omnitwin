// Plants one fault from faults.json: node plant.mjs <name>. Exits 1 when its text is not found exactly once.
import { readFileSync, writeFileSync } from "node:fs";
const fault = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"))[process.argv[2]];
if (fault === undefined) { console.log("no such fault"); process.exit(1); }
const text = readFileSync(fault.file, "utf8");
if (text.split(fault.from).length !== 2) { console.log("the text to change is not found exactly once"); process.exit(1); }
writeFileSync(fault.file, text.replace(fault.from, fault.to));
console.log(`planted ${process.argv[2]}`);
