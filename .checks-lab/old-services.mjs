// House checks lab: runs test files with older versions of some of the API's services put in their place, and holds the
// result to what is named. Hosted runner only; the files are put back whatever happens.
//   node .checks-lab/old-services.mjs <what the older files' names begin with, before two dashes> <all-but|only> <list of case titles> <test file> ...
// all-but: every case must fail but those listed, which must pass. only: those listed must fail and every other pass.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const [folder, mode, list, ...tests] = process.argv.slice(2), lab = ".checks-lab", api = "packages/api", services = `${api}/src/services`, out = process.env.LAB_OUT, report = `${out}/old-services-${folder}.json`;
const files = readdirSync(lab).filter((f) => f.startsWith(`${folder}--`)).map((f) => f.slice(folder.length + 2)), titles = readFileSync(`${lab}/${list}`, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); mkdirSync(`${out}/kept-${folder}`, { recursive: true });
for (const f of files) copyFileSync(`${services}/${f}`, `${out}/kept-${folder}/${f}`);
let cases = []; if (files.length === 0) throw new Error("no older files");
try {
  for (const f of files) copyFileSync(`${lab}/${folder}--${f}`, `${services}/${f}`);
  const ran = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--reporter=json", `--outputFile=${report}`, ...tests], { cwd: api, stdio: "inherit", env: { ...process.env, TZ: "UTC" } });
  console.log(`vitest ended ${ran.status}`); cases = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((t) => t.assertionResults);
} finally { for (const f of files) copyFileSync(`${out}/kept-${folder}/${f}`, `${services}/${f}`); }
let bad = 0; const say = (l) => { bad += 1; console.log(`LOOK ${l}`); };
for (const t of titles) if (cases.filter((c) => c.title === t).length !== 1) say(`"${t}" did not run exactly once`);
for (const c of cases) { const named = titles.includes(c.title), fails = mode === "only" ? named : !named; if (c.status !== (fails ? "failed" : "passed")) say(`"${c.title}" ${c.status}, expected ${fails ? "failed" : "passed"}`); }
const n = (s) => cases.filter((c) => c.status === s).length; console.log(`${folder}: ${cases.length} cases, ${n("failed")} failed, ${n("passed")} passed, ${cases.length - n("failed") - n("passed")} other; ${bad === 0 ? "as named" : `${bad} not as named`}`);
process.exit(cases.length > 0 && bad === 0 ? 0 : 1);
