// The numbers of every address, before the change against after it, and the change's own table against the numbers before it.
//   node route-numbers.mjs table <test file> <table.json>      node route-numbers.mjs compare <test file> <before.json> <after.json>
import { readFileSync, writeFileSync } from "node:fs";
const [what, test, one, two] = process.argv.slice(2); const NAMES = { REQUESTS_A_MINUTE: 100, LIVE_LINES_A_MINUTE: 300 };
const isLine = (name) => name.startsWith("GET /ws/");
const table = [...readFileSync(test, "utf8").matchAll(/^ {4}\["(GET|POST|PUT|PATCH|DELETE)", "([^"]+)", (\d+|[A-Z_]+)/gmu)].map(([, method, url, most]) => [method, url, NAMES[most] ?? Number(most)]);
if (table.length < 30 || table.some(([, , most]) => !Number.isInteger(most))) { console.log("NUMBERS the table could not be read"); process.exit(1); }
if (what === "table") { writeFileSync(one, JSON.stringify(table.map(([method, url]) => [method, url]))); process.exit(0); }
const [before, after] = [one, two].map((file) => JSON.parse(readFileSync(file, "utf8"))); let bad = 0; const wrong = (words) => { bad += 1; console.log(`NUMBERS ${words}`); };
const now = new Map(after.all); if (now.size !== before.all.length) wrong(`${before.all.length} addresses before, ${now.size} after`);
const windows = new Map(after.all.map(([name, , seconds]) => [name, seconds])); for (const [name, , seconds] of before.all) if (windows.get(name) !== seconds) wrong(`${name}: its number is for ${seconds} s before, for ${windows.get(name)} s after`);
const kinds = {}; for (const [name, most] of before.all) { kinds[most] = (kinds[most] ?? 0) + 1; const then = now.get(name); if (isLine(name)) { console.log(`NUMBERS ${name}: ${most} before, ${then} after`); if (most !== "100" || then !== "300") wrong("a line's opening is not 100 before and 300 after"); } else if (then !== most) wrong(`${name}: ${most} before, ${then} after`); }
console.log(`NUMBERS ${before.all.length} addresses asked plainly before the change, by their number: ${JSON.stringify(kinds)}`);
const said = new Map(before.asked); const saidNow = new Map(after.asked);
for (const [method, url, most] of table) { const name = `${method} ${url}`; const was = said.get(name); const is = saidNow.get(name); if (is !== String(most)) wrong(`${name}: the table says ${most}, the finished code ${is}`); if (!isLine(name) && was !== String(most)) wrong(`${name}: the table says ${most}, the code before it ${was}`); }
const pattern = (route) => new RegExp(`^${route.replace(/[.+?^${}()|[\]\\]/gu, "\\$&").replace(/:[A-Za-z]+(\\\|:[A-Za-z]+)*/gu, "[^/]+").replace("*", ".*")}$`, "u");
for (const [name, most] of before.all) if (most !== "100" && most !== "undefined") { const [method, route] = name.split(" "); if (!table.some(([m, url, n]) => m === method && String(n) === most && pattern(route).test(url))) wrong(`${name} has ${most} and is not in the table`); }
console.log(`NUMBERS GET /plans/abc234 before the change: ${said.get("GET /plans/abc234")}; the table's ${table.length} rows ${bad === 0 ? "stand on both" : "do not all stand"}`);
console.log(bad === 0 ? "NUMBERS unchanged but for the two lines' openings" : `NUMBERS ${bad} wrong`); process.exit(bad === 0 ? 0 : 1);
