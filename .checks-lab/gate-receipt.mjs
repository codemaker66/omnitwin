// House checks lab: reads the newest receipt the repository's platform database gate wrote on this runner, and adds to
// the results whether it passed, how many migrations it applied, and how many cases of each suite named it ran.
//   node .checks-lab/gate-receipt.mjs <the part's results file> <suite file name> [<suite file name> ...]
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [results = "", ...wanted] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
const folder = join("packages", "api", ".test-results", "platform-db");
let runs = [];
try { runs = readdirSync(folder).sort(); } catch { /* the gate has not run here */ }
const newest = runs.at(-1);
if (newest === undefined) { say("gate: no receipt, it has not run here"); process.exit(1); }
const receipt = JSON.parse(readFileSync(join(folder, newest, "receipt.json"), "utf8"));
const files = receipt.tests?.files ?? [];
const passedIn = (name) => files.find((file) => String(file.path).replaceAll("\\", "/").endsWith(`/${name}`))?.passed ?? 0;
say(`gate ${String(receipt.status)}: ${String(receipt.tests?.passed ?? 0)} cases in ${String(files.length)} files; migrations ${String(receipt.migration?.priorMigrationCount ?? "?")} before, ${String(receipt.migration?.migrationCount ?? "?")} after; ${wanted.map((name) => `${name} ${String(passedIn(name))}`).join(", ")}${receipt.error === undefined ? "" : `; ${String(receipt.error.message).slice(0, 300)}`}`);
process.exit(receipt.status === "passed" && wanted.every((name) => passedIn(name) > 0) ? 0 : 1);
