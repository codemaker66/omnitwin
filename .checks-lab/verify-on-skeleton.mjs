// Bridge checks lab: the verifier's PostgreSQL cases on its skeleton, where each of the two functions is there and does
// nothing yet. Every case must fail there, or it holds nothing. The file is written into this runner's checkout only
// and put back. Run inside packages/api.  Exit 0: every case ran and failed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const FILE = "src/services/plan-verify.ts";
const REPORT = `${process.env.LAB_OUT}/verify-on-skeleton.json`;
const built = readFileSync(FILE, "utf8");
writeFileSync(FILE, `export async function verifyPlanProjections() { throw new Error("verifyPlanProjections: not built"); }
export async function pruneOldSaveRecords() { throw new Error("pruneOldSaveRecords: not built"); }
`);
spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/__tests__/plan-verify-postgres.test.ts", "--maxWorkers=1", "--reporter=verbose", "--reporter=json", `--outputFile.json=${REPORT}`], { stdio: "inherit" });
writeFileSync(FILE, built);
if (spawnSync("git", ["status", "--porcelain", "--", FILE], { encoding: "utf8" }).stdout.trim() !== "") { console.log("the file could not be put back"); process.exit(1); }
if (!existsSync(REPORT)) { console.log("no report was written"); process.exit(1); }
const cases = JSON.parse(readFileSync(REPORT, "utf8")).testResults.flatMap((suite) => suite.assertionResults);
for (const one of cases) console.log(`  ${one.status}: ${one.title}: ${String(one.failureMessages?.[0] ?? "").split("\n")[0]}`);
const failed = cases.filter((one) => one.status === "failed" && String(one.failureMessages?.[0]).includes("not built")).length;
console.log(`on the skeleton: ${String(failed)} of ${String(cases.length)} cases failed because nothing is built`);
process.exit(cases.length > 0 && failed === cases.length ? 0 : 1);
