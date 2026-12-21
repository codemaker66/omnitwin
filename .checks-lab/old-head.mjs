// Runs the API's named test files on the code of an earlier public commit, the shared types included, which the API
// reads built: the named files are taken as that commit has them, the shared types are built from them, the tests run,
// and then every file is put back and the types are built again. Run inside packages/api, on a hosted runner only.
//   node ../../.checks-lab/old-head.mjs <commit> <list file> <path from the root> [<path> ...]
// Prints one line for each case with its status, then a count. Exits 0 when every case passed, 1 when any failed, 3 when
// the step could not be run, and 2 when the checkout or the built types could not be put back, which stops the steps
// after it from being believed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const [commit, list, ...paths] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/u.test(commit ?? "") || list === undefined || paths.length === 0) {
  throw new Error("usage: old-head.mjs <commit> <list file> <path> [<path> ...]");
}
const ROOT = resolve("../..");
const OUT = process.env.LAB_OUT ?? ROOT;
const git = (...args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
const build = () => spawnSync(process.execPath, ["./node_modules/typescript/bin/tsc", "--project", "tsconfig.build.json"], {
  cwd: join(ROOT, "packages", "types"), stdio: "inherit",
}).status;
const files = readFileSync(join(ROOT, ".checks-lab", list), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");

let status = 1;
try {
  if (git("fetch", "--quiet", "--depth=1", "origin", commit).status !== 0) throw new Error("the commit could not be fetched");
  if (git("checkout", "--quiet", "FETCH_HEAD", "--", ...paths).status !== 0) throw new Error("the old files could not be taken");
  console.log(`taken from ${commit}: ${paths.join(" ")}`);
  if (build() !== 0) throw new Error("the shared types did not build from the old files");
  const report = join(OUT, "old-head.json");
  const run = spawnSync(process.execPath, [
    "node_modules/vitest/vitest.mjs", "run", ...files, "--maxWorkers=1", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`,
  ], { stdio: "inherit", env: { ...process.env, TZ: "UTC" } });
  const suites = existsSync(report) ? JSON.parse(readFileSync(report, "utf8")).testResults ?? [] : [];
  const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
  for (const one of cases) console.log(`CASE ${one.status}: ${one.fullName}`);
  const count = (kind) => cases.filter((one) => one.status === kind).length;
  console.log(`OLD HEAD ${commit}: ${String(cases.length)} cases, ${String(count("passed"))} passed, ${String(count("failed"))} failed`);
  status = run.status === 0 && cases.length > 0 ? 0 : 1;
} catch (error) {
  // Not a failing case: the step could not be run. Told apart from one by its exit status.
  console.log(`!!! ${error instanceof Error ? error.message : String(error)}`);
  status = 3;
} finally {
  git("reset", "--quiet", "HEAD", "--", "packages");
  git("checkout", "--quiet", "--", "packages");
  const clean = git("status", "--porcelain", "--", "packages").stdout.trim() === "";
  const rebuilt = build() === 0;
  if (!clean || !rebuilt) {
    console.log("!!! the checkout or the shared types could not be put back");
    process.exit(2);
  }
  console.log("put back, and the shared types built again from the candidate");
}
process.exit(status);
