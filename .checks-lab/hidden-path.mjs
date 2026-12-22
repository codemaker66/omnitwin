// Bridge checks lab: one planted fault that no other step can plant. Which addresses are hidden in a log is said in the
// types package, and the API reads that package as it was built, so the fault is planted in the source and the package
// is built with it. Then the closed saving's PostgreSQL cases run, the source is put back and the package is built again.
//   node .checks-lab/hidden-path.mjs     from the root
// Exit 0: the case that holds the request log failed, and the checkout and the build are as they were.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");

const FILE = "packages/types/src/capability-paths.ts";
const FROM = "  \"plans\",\n";
const HELD = "the request log of a save and of a state read holds `:token` where the plan's id stood";
const report = `${process.env.LAB_OUT}/the-save-path-is-not-hidden.json`;
const build = () => spawnSync(process.execPath, ["node_modules/typescript/bin/tsc", "--project", "tsconfig.build.json"], { cwd: "packages/types", stdio: "inherit" }).status === 0;

const text = readFileSync(FILE, "utf8");
if (text.split(FROM).length !== 2) { console.log("unclear: the text to change was not found once"); process.exit(1); }
writeFileSync(FILE, text.replace(FROM, ""));
const planted = build();
if (planted) spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/__tests__/plan-closed-postgres.test.ts", "--maxWorkers=1", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { cwd: "packages/api", stdio: "inherit" });
writeFileSync(FILE, text);
const back = build() && spawnSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).stdout.trim() === "";
if (!planted || !back || !existsSync(report)) { console.log(`unclear: planted ${String(planted)}, put back ${String(back)}, report ${String(existsSync(report))}`); process.exit(1); }
const cases = (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []);
const failed = cases.filter((one) => one.status === "failed").map((one) => one.title);
for (const title of failed) console.log(`  failed: ${title}`);
console.log(`the-save-path-is-not-hidden ${failed.includes(HELD) ? "killed" : "SURVIVED"} ${String(failed.length)} of ${String(cases.length)}`);
process.exit(failed.includes(HELD) ? 0 : 1);
