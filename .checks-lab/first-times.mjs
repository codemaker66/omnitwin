// first-times.mjs <waits.json> : one line for the one case: its time, the press of Add, the longest other wait.
import { readFileSync } from "node:fs";
const { steps, cases } = JSON.parse(readFileSync(process.argv[2], "utf8")); const s = (ms) => (ms / 1000).toFixed(1);
const add = steps.filter((x) => /'Add', exact: true/u.test(x.what)); const rest = steps.filter((x) => !add.includes(x)).sort((a, b) => b.ms - a.ms)[0];
console.log(cases.map((c) => `${c.status} in ${s(c.ms)} s of ${c.limit / 1000}`).join(" / "), `| Add ${add.map((x) => s(x.ms)).join(", ") || "under 0.2"} | next longest ${rest ? `${s(rest.ms)} s ${rest.what.slice(0, 60)}` : "-"}`);
