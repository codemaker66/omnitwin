// Bridge checks lab: the repository's own platform database gate with the two new PostgreSQL files in its list.
// The list is a constant in the gate's own script. This adds the two entries to this runner's checkout only, after
// the entry they belong beside, runs the gate through platform-gate.mjs, and puts the script back whatever the
// gate answered. The gate itself refuses a listed file that did not run or that skipped a case, so a pass means
// the new files ran whole on the gate's database. Run inside packages/api.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");

const SCRIPT = "src/scripts/run-platform-postgres-tests.ts";
const AFTER = "  \"src/__tests__/plan-load-postgres.test.ts\",\n";
const ADDED = [
  "  // Saving a plan document while saving is closed: refused after every check, stored, charged and announced nowhere (T-926).\n",
  "  \"src/__tests__/plan-closed-postgres.test.ts\",\n",
  "  // Where a plan stands, held to what the load tells the same reader of the same plan (T-926).\n",
  "  \"src/__tests__/plan-state-postgres.test.ts\",\n",
].join("");
const text = readFileSync(SCRIPT, "utf8");
const at = text.indexOf(AFTER);
if (at < 0 || text.indexOf(AFTER, at + 1) >= 0 || text.includes("plan-closed-postgres") || text.includes("plan-state-postgres")) {
  console.log("unclear: the place for the new entries was not found once, or they are already there");
  process.exit(1);
}
const listed = (source) => (source.match(/^ {2}"src\/__tests__\/[a-z0-9-]+\.test\.ts",$/gmu) ?? []).length;
writeFileSync(SCRIPT, text.slice(0, at + AFTER.length) + ADDED + text.slice(at + AFTER.length));
console.log(`the gate's list: ${String(listed(text))} files before, ${String(listed(readFileSync(SCRIPT, "utf8")))} with the two new ones`);
const gate = spawnSync(process.execPath, ["../../.checks-lab/platform-gate.mjs"], { stdio: "inherit" });
writeFileSync(SCRIPT, text);
const left = spawnSync("git", ["status", "--porcelain", "--", SCRIPT], { encoding: "utf8" }).stdout.trim();
if (left !== "") { console.log("the gate's script could not be put back"); process.exit(1); }
console.log(`the gate with the two new files exit=${String(gate.status ?? 1)}`);
process.exit(gate.status ?? 1);
