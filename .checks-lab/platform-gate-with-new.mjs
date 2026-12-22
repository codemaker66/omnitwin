// Bridge checks lab: the repository's own platform database gate with the three new PostgreSQL files in its list.
// The list is a constant in the gate's own script. This adds the three entries to this runner's checkout only, after
// the entry they belong beside, runs the gate through platform-gate.mjs, and puts the script back whatever the
// gate answered. The gate itself refuses a listed file that did not run or that skipped a case, so a pass means
// the new files ran whole on the gate's database. Run inside packages/api.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");

const SCRIPT = "src/scripts/run-platform-postgres-tests.ts";
const AFTER = "  \"src/__tests__/plan-load-postgres.test.ts\",\n";
const ADDED = [
  "  // A plan kept as one document has its rows written only by its declared writers, and a row plan's as before (T-926).\n",
  "  \"src/__tests__/plan-rows-guard-postgres.test.ts\",\n",
  "  // The older write routes refuse a plan kept as one document in the write itself, and save a row plan exactly as before (T-926).\n",
  "  \"src/__tests__/older-routes-refuse-postgres.test.ts\",\n",
  "  // The nightly check of a document plan's rows against its stored document counts and names, and changes no plan (T-926).\n",
  "  \"src/__tests__/plan-verify-postgres.test.ts\",\n",
].join("");
const text = readFileSync(SCRIPT, "utf8");
const at = text.indexOf(AFTER);
if (at < 0 || text.indexOf(AFTER, at + 1) >= 0 || text.includes("plan-rows-guard-postgres") || text.includes("older-routes-refuse-postgres") || text.includes("plan-verify-postgres")) {
  console.log("unclear: the place for the new entries was not found once, or they are already there");
  process.exit(1);
}
const listed = (source) => (source.match(/^ {2}"src\/__tests__\/[a-z0-9-]+\.test\.ts",$/gmu) ?? []).length;
writeFileSync(SCRIPT, text.slice(0, at + AFTER.length) + ADDED + text.slice(at + AFTER.length));
console.log(`the gate's list: ${String(listed(text))} files before, ${String(listed(readFileSync(SCRIPT, "utf8")))} with the three new ones`);
const gate = spawnSync(process.execPath, ["../../.checks-lab/platform-gate.mjs"], { stdio: "inherit" });
writeFileSync(SCRIPT, text);
const left = spawnSync("git", ["status", "--porcelain", "--", SCRIPT], { encoding: "utf8" }).stdout.trim();
if (left !== "") { console.log("the gate's script could not be put back"); process.exit(1); }
console.log(`the gate with the three new files exit=${String(gate.status ?? 1)}`);
process.exit(gate.status ?? 1);
