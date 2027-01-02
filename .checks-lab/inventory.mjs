// Is every browser case counted by the release gate, and every counted case still there? node inventory.mjs <repository> <playwright's own list, as JSON>
import { readFileSync } from "node:fs"; import { join } from "node:path"; import { pathToFileURL } from "node:url";
const [root, list] = process.argv.slice(2), { BROWSER_POLICY, flattenReport } = await import(pathToFileURL(join(root, ".github/gpu/reconcile-browser.mjs")).href);
const text = readFileSync(list, "utf8"), rows = flattenReport(JSON.parse(text.slice(text.indexOf("{")))), counted = JSON.parse(readFileSync(join(root, ".github/gpu/browser-baseline.json"), "utf8")).cases;
const name = (row) => `${row.file} | ${row.title ?? row.id}`, have = new Set(rows.map((row) => row.id)), known = new Set(counted.map((row) => row.id)), more = rows.filter((row) => !known.has(row.id)), gone = counted.filter((row) => !have.has(row.id));
console.log(`LAB   browser cases: ${rows.length} there, ${counted.length} counted, the gate expects ${BROWSER_POLICY?.total ?? "?"}; ${more.length} not counted, ${gone.length} counted and gone`);
for (const row of [...more.map((one) => `not counted: ${name(one)}`), ...gone.map((one) => `gone: ${name(one)}`)].slice(0, 20)) console.log(`LAB     ${row.slice(0, 240)}`);
process.exit(more.length + gone.length === 0 && (BROWSER_POLICY?.total ?? rows.length) === rows.length ? 0 : 1);
