// The suite that freezes a layout for a phase of its event, once for each planted fault, each time on a database of its
// own: it seeds fixed rows that nothing may change afterwards, so it runs only once on any one database.
//   node .checks-lab/freeze.mjs before|faults <first fault> <second fault>
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const SUITE = "src/__tests__/phase-layout-snapshot-postgres.test.ts";
const OURS = "freezes a layout one of whose event details does not read";
const faults = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"));
function run(database) {
  const url = `postgresql://postgres:postgres@127.0.0.1:55476/omnitwin_timeline_0060_${database}`;
  const report = `${process.env.LAB_OUT}/freeze-${database}.json`;
  spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", SUITE, "--reporter=json", `--outputFile=${report}`],
    { cwd: "packages/api", encoding: "utf8", timeout: 600000, env: { ...process.env, VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL: url } });
  const cases = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((file) => file.assertionResults);
  const failed = cases.filter((one) => one.status === "failed").map((one) => one.title);
  const passed = cases.filter((one) => one.status === "passed").length;
  return { failed, says: `${cases.length} cases: ${passed} passed, ${failed.length} failed, ${cases.length - passed - failed.length} other; failed: ${failed.join(" | ") || "none"}`,
    onlyOurs: failed.length === 1 && failed[0].startsWith(OURS) && passed === cases.length - 1, all: cases.length > 0 && passed === cases.length };
}
const [mode, ...names] = process.argv.slice(2);
if (mode === "before") {
  const got = run("before");
  console.log(`on master's services: ${got.says}`);
  process.exit(got.onlyOurs ? 0 : 1);
}
let right = true;
const control = run("control");
console.log(`nothing planted: ${control.says}`);
right &&= control.all;
for (const [at, name] of names.entries()) {
  const { file, from, to } = faults[name];
  const text = readFileSync(file, "utf8");
  if (text.split(from).length !== 2) { console.log(`${name}: its text is not there once`); right = false; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const got = run(`fault_${String(at + 1)}`);
  writeFileSync(file, text);
  console.log(`${name} ${got.onlyOurs ? "killed" : got.failed.length > 0 ? "killed, not by the new case alone" : "SURVIVED"}: ${got.says}`);
  right &&= got.failed.length > 0;
}
process.exit(right ? 0 : 1);
