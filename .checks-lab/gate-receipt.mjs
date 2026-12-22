// House checks lab: reads the newest receipt the repository's platform gate wrote on this runner and says whether
// the gate passed with this branch's handoff and paper suites inside it. Exit 0 only then.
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
// The last three read modules this branch changes. They are checked here, inside the gate on its empty database,
// and not run a second time on the database the gate has used: changeover-postgres counts a cloth twice when an
// earlier run of itself left an asset of the same name, because the sheet keys accessories by the parent asset's
// name (that is so on the parent commit too).
const wanted = ["ops-handoff-recompile-postgres.test.ts", "ops-handoff-access-postgres.test.ts", "sheet-paper-check-postgres.test.ts", "claim-new-draft-postgres.test.ts",
  "untitled-event-reads-postgres.test.ts", "changeover-postgres.test.ts", "hallkeeper-phase-plan-postgres.test.ts"];
const passedIn = (name) => files.find((file) => String(file.path).replaceAll("\\", "/").endsWith(`/${name}`))?.passed ?? 0;
console.log(`gate ${String(receipt.status)}: ${String(receipt.tests?.passed ?? 0)} cases in ${String(files.length)} files, ${String(receipt.startedAt)} to ${String(receipt.completedAt)}`);
console.log(`migrations: ${String(receipt.migration?.priorMigrationCount ?? "?")} before, ${String(receipt.migration?.migrationCount ?? "?")} after`);
for (const name of wanted) console.log(`  ${name}: ${String(passedIn(name))} passed`);
if (receipt.error !== undefined) console.log(`  ${String(receipt.error.message)}`);
process.exit(receipt.status === "passed" && wanted.every((name) => passedIn(name) > 0) ? 0 : 1);
