// The numbers of every address, before the change against after it, and the change's own table against the numbers before it.
//   node route-numbers.mjs table <test file> <table.json>      node route-numbers.mjs compare <test file> <before.json> <after.json>
//   node route-numbers.mjs whole <test file> <after.json>: the table against the finished code alone, on the master of the day: every row right, and no address with a number of its own left out.
import { readFileSync, writeFileSync } from "node:fs";
const [what, test, one, two] = process.argv.slice(2); const NAMES = { REQUESTS_A_MINUTE: 100, LIVE_LINES_A_MINUTE: 300 };
const isLine = (name) => name.startsWith("GET /ws/");
const table = [...readFileSync(test, "utf8").matchAll(/^ {4}\["(GET|POST|PUT|PATCH|DELETE)", "([^"]+)", (\d+|[A-Z_]+)/gmu)].map(([, method, url, most]) => [method, url, NAMES[most] ?? Number(most)]);
if (table.length < 30 || table.some(([, , most]) => !Number.isInteger(most))) { console.log("NUMBERS the table could not be read"); process.exit(1); }
if (what === "table") { writeFileSync(one, JSON.stringify(table.map(([method, url]) => [method, url]))); process.exit(0); }
const pattern = (route) => new RegExp(`^${route.replace(/[.+?^${}()|[\]\\]/gu, "\\$&").replace(/:[A-Za-z]+(\\\|:[A-Za-z]+)*/gu, "[^/]+").replace("*", ".*")}$`, "u");
const inTable = (name, most) => { const [method, route] = name.split(" "); return table.some(([m, url, n]) => m === method && String(n) === most && pattern(route).test(url)); };
if (what === "whole") {
  const { all, asked } = JSON.parse(readFileSync(one, "utf8")); const is = new Map(asked); const own = all.filter(([, most]) => most !== "100" && most !== "undefined");
  const wrong = [...table.filter(([method, url, most]) => is.get(`${method} ${url}`) !== String(most)).map(([method, url, most]) => `${method} ${url}: the table says ${most}, the code ${is.get(`${method} ${url}`)}`),
    ...own.filter(([name, most]) => !inTable(name, most)).map(([name, most]) => `the table has no row for it: ${name} has ${most}`)];
  for (const words of wrong) console.log(`NUMBERS ${words}`);
  console.log(`NUMBERS ${all.length} addresses, ${own.length} with a number other than the ordinary hundred; the table has ${table.length} rows`); console.log(wrong.length === 0 ? "NUMBERS the table is whole and right" : `NUMBERS ${wrong.length} wrong`); process.exit(wrong.length === 0 ? 0 : 1);
}
const [before, after] = [one, two].map((file) => JSON.parse(readFileSync(file, "utf8"))); let bad = 0; const wrong = (words) => { bad += 1; console.log(`NUMBERS ${words}`); };
const now = new Map(after.all); if (now.size !== before.all.length) wrong(`${before.all.length} addresses before, ${now.size} after`);
const windows = new Map(after.all.map(([name, , seconds]) => [name, seconds])); for (const [name, , seconds] of before.all) if (windows.get(name) !== seconds) wrong(`${name}: its number is for ${seconds} s before, for ${windows.get(name)} s after`);
const kinds = {}; for (const [name, most] of before.all) { kinds[most] = (kinds[most] ?? 0) + 1; const then = now.get(name); if (isLine(name)) { console.log(`NUMBERS ${name}: ${most} before, ${then} after`); if (most !== "100" || then !== "300") wrong("a line's opening is not 100 before and 300 after"); } else if (then !== most) wrong(`${name}: ${most} before, ${then} after`); }
console.log(`NUMBERS ${before.all.length} addresses asked plainly before the change, by their number: ${JSON.stringify(kinds)}`);
const said = new Map(before.asked); const saidNow = new Map(after.asked); let rows = 0; const wrongRow = (words) => { rows += 1; wrong(words); };
for (const [method, url, most] of table) { const name = `${method} ${url}`; const was = said.get(name); const is = saidNow.get(name); if (is !== String(most)) wrongRow(`${name}: the table says ${most}, the finished code ${is}`); if (!isLine(name) && was !== String(most)) wrongRow(`${name}: the table says ${most}, the code before it ${was}`); }
let own = 0; const missing = [];
for (const [name, most] of before.all) if (most !== "100" && most !== "undefined") { own += 1; const [method, route] = name.split(" "); if (!table.some(([m, url, n]) => m === method && String(n) === most && pattern(route).test(url))) missing.push(`${name} has ${most} before and ${now.get(name)} after`); }
// A gap in the table is said as one: it is not a number that the change has moved (those are named above).
for (const words of missing) wrong(`the table has no row for it: ${words}`);
console.log(`NUMBERS ${own} addresses with a number other than the ordinary hundred, ${own - missing.length} of them in the table`);
console.log(`NUMBERS GET /plans/abc234 before the change: ${said.get("GET /plans/abc234")}; the table's ${table.length} rows: ${rows === 0 ? "all stand on both" : `${rows} wrong`}`);
console.log(bad === 0 ? "NUMBERS unchanged but for the two lines' openings" : `NUMBERS ${bad} wrong`); process.exit(bad === 0 ? 0 : 1);
