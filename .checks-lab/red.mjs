// red.mjs <vitest json report> <where to write the red files' names>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
const [report, out] = process.argv.slice(2);
if (!existsSync(report)) { console.log("NO REPORT"); process.exit(0); }
const { testResults, numTotalTests, numPassedTests, numFailedTests } = JSON.parse(readFileSync(report, "utf8"));
console.log(`${testResults.length} files, ${numTotalTests} cases, ${numPassedTests} passed, ${numFailedTests} failed`);
const red = [];
for (const file of testResults) {
  const failed = file.assertionResults.filter((one) => one.status === "failed");
  if (failed.length === 0 && file.status !== "failed") continue;
  const name = relative(process.cwd(), file.name);
  red.push(name);
  if (failed.length === 0) console.log(`RED ${name}: the file itself. ${String(file.message).slice(0, 300)}`);
  for (const one of failed) {
    const words = (one.failureMessages?.[0] ?? "").replace(/\x1b\[[0-9;]*m/g, "");
    const at = words.split("\n").find((line) => line.includes("/src/") && !line.includes("node_modules"))?.trim() ?? "";
    console.log(`RED ${name}:: ${one.fullName} || ${words.split("\n")[0].slice(0, 260)} || ${at.replace(/^.*\/packages\/web\//, "")}`);
  }
}
if (out !== "/dev/null") writeFileSync(out, red.join("\n"));
