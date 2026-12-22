// House checks lab: reads the newest receipt the repository's platform gate wrote on this runner and says whether
// the gate passed with this branch's four database suites inside it. Exit 0 only then.
//   node .checks-lab/gate-receipt.mjs      (from the repository root, after the gate)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const folder = join("packages", "api", ".test-results", "platform-db");
let runs = [];
try { runs = readdirSync(folder).sort(); } catch { /* the gate has not run here */ }
const newest = runs.at(-1);
if (newest === undefined) { console.log("no receipt: the gate has not run here"); process.exit(1); }
const receipt = JSON.parse(readFileSync(join(folder, newest, "receipt.json"), "utf8"));
const files = receipt.tests?.files ?? [];
// The new suite, the two this branch adds cases to, and the one that reads guest leads through the changed rule.
const wanted = ["client-file-postgres.test.ts", "client-search-postgres.test.ts", "guest-lead-tenancy-postgres.test.ts",
  "correlated-subqueries-postgres.test.ts"];
const passedIn = (name) => files.find((file) => String(file.path).replaceAll("\\", "/").endsWith(`/${name}`))?.passed ?? 0;
console.log(`gate ${String(receipt.status)}: ${String(receipt.tests?.passed ?? 0)} cases in ${String(files.length)} files, ${String(receipt.startedAt)} to ${String(receipt.completedAt)}`);
console.log(`migrations: ${String(receipt.migration?.priorMigrationCount ?? "?")} before, ${String(receipt.migration?.migrationCount ?? "?")} after`);
for (const name of wanted) console.log(`  ${name}: ${String(passedIn(name))} passed`);
if (receipt.error !== undefined) console.log(`  ${String(receipt.error.message)}`);
process.exit(receipt.status === "passed" && wanted.every((name) => passedIn(name) > 0) ? 0 : 1);
