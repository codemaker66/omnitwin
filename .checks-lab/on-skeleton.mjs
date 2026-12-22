// Bridge checks lab: the new test files on the code before the change. The release's skeleton is taken from a commit
// that is public: its types package throws "not built" from every function this work builds, and its API has no route
// that saves a plan or says where one stands, and opens every plan from its rows. A new API module that did not exist
// there is written as one whose every export throws "not built". Everything goes into this runner's checkout only and
// is put back.
//   node .checks-lab/on-skeleton.mjs <types|saves|load>     from the root
// Prints every case with its status, and one line for each file. Exit 0: every file that holds new behaviour has a
// case that failed there, or could not be read there at all. A case that passes there is printed: what it holds was so
// before the change too.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");

const SKELETON = "5bcc123bf70220d3302f2378487c84dd82fda25d";
const API = ["packages/api/src/routes/plans.ts", "packages/api/src/services/plan-load.ts"];
const SETS = {
  types: {
    pkg: "types", list: "types-new.txt", stub: [],
    take: ["plan-held", "plan-projection", "plan-save-id", "plan-save", "plan-texts", "plan-envelope"].map((name) => `packages/types/src/${name}.ts`),
    // It pins the digests of documents the code already gave, so it passes there.
    asBefore: ["src/__tests__/plan-rows-derivation.golden.test.ts"],
  },
  saves: {
    pkg: "api", list: "api-saves.txt", take: API, asBefore: [],
    stub: ["packages/api/src/services/plan-access.ts", "packages/api/src/services/plan-save-admit.ts", "packages/api/src/routes/plan-save-routes.ts"],
  },
  load: { pkg: "api", list: "api-load.txt", take: API, stub: [], asBefore: [] },
};
const set = SETS[process.argv[2] ?? ""];
if (set === undefined) throw new Error("which files?");
const git = (...args) => spawnSync("git", args, { encoding: "utf8" });
const files = readFileSync(`.checks-lab/${set.list}`, "utf8").split("\n").filter((line) => line !== "");
const report = `${process.env.LAB_OUT}/on-skeleton-${process.argv[2]}.json`;

if (git("fetch", "--quiet", "--depth=1", "origin", SKELETON).status !== 0 || git("checkout", "--quiet", "FETCH_HEAD", "--", ...set.take).status !== 0) {
  console.log("unclear: the skeleton could not be taken"); process.exit(1);
}
for (const path of set.stub) {
  const names = [...readFileSync(path, "utf8").matchAll(/^export (?:async )?(?:function|const) (\w+)/gmu)].map((match) => match[1]);
  writeFileSync(path, `const notBuilt = (name) => () => { throw new Error(\`\${name}: not built\`); };\n${names.map((name) => `export const ${name} = notBuilt("${name}");\n`).join("")}`);
  console.log(`${path}: ${String(names.length)} exports, none built`);
}
spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...files, "--maxWorkers=1", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { cwd: `packages/${set.pkg}`, stdio: "inherit" });
git("reset", "--quiet", "HEAD", "--", "packages"); git("checkout", "--quiet", "--", "packages");
if (git("status", "--porcelain", "--", "packages").stdout.trim() !== "") { console.log("the checkout could not be put back"); process.exit(1); }
if (!existsSync(report)) { console.log("no report was written"); process.exit(1); }

const suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? [];
let wrong = 0;
for (const file of files) {
  const suite = suites.find((one) => one.name.endsWith(file));
  const cases = suite?.assertionResults ?? [];
  for (const one of cases) console.log(`  ${one.status}: ${one.fullName}: ${String(one.failureMessages?.[0] ?? "").split("\n")[0].slice(0, 160)}`);
  const failed = cases.filter((one) => one.status === "failed").length;
  const passed = cases.filter((one) => one.status === "passed").length;
  const unread = suite !== undefined && cases.length === 0;
  const asBefore = set.asBefore.includes(file);
  const right = suite !== undefined && failed + passed === cases.length && (asBefore ? failed === 0 && passed > 0 : failed > 0 || unread);
  if (!right) wrong += 1;
  console.log(`FILE ${file}: ${unread ? `could not be read there: ${String(suite.message ?? "").split("\n")[0].slice(0, 160)}` : `${String(failed)} of ${String(cases.length)} failed, ${String(passed)} passed`}${asBefore ? " (as before the change)" : ""}: ${right ? "right" : "NOT RIGHT"}`);
}
process.exit(wrong === 0 ? 0 : 1);
