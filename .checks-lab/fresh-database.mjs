// House checks lab: planted faults in a migration. The payments tests apply the checkout's migrations to their
// database once, so a fault in one of them shows only on an empty database: each fault here gets a new one.
//   node .checks-lab/fresh-database.mjs <part>
// plan.json: { "parts": { "<part>": { "fresh": { "against": "<list file>", "names": [ ... ] } } } }, faults.json as in run.mjs.
// Writes results-<part>.txt in the same words as run.mjs. Hosted runner only.
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const part = process.argv[2] ?? "", OUT = process.env.LAB_OUT ?? "", ROOT = process.cwd(), API = join(ROOT, "packages", "api");
const url = new URL(process.env.VENVIEWER_PAYMENTS_TEST_DATABASE_URL ?? "postgresql://none.invalid/none"), DATABASE = "venviewer_payments_test";
if (url.hostname !== "127.0.0.1" || url.pathname !== `/${DATABASE}`) { console.log("the payments tests have no database here"); process.exit(5); }
const { against, names } = JSON.parse(readFileSync(".checks-lab/plan.json", "utf8")).parts[part].fresh;
const files = readFileSync(join(".checks-lab", against), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
const faults = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8")), results = join(OUT, `results-${part}.txt`);
writeFileSync(results, "");
const say = (line) => { console.log(line); appendFileSync(results, `${line}\n`); };

function fresh() {
  for (const sql of [`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`, `CREATE DATABASE ${DATABASE}`]) {
    const done = spawnSync("psql", [`--host=${url.hostname}`, `--port=${url.port}`, `--username=${url.username}`, "--dbname=postgres", "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", `--command=${sql}`],
      { encoding: "utf8", env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) } });
    if (done.status !== 0) throw new Error(`the database could not be made again: ${done.stderr}`);
  }
}

function run(name) {
  fresh();
  const report = join(OUT, `${name}.json`), log = openSync(join(OUT, `${name}.log`), "w");
  rmSync(report, { force: true });
  const done = spawnSync("timeout", ["--kill-after=10", "180", process.execPath, "node_modules/vitest/vitest.mjs", "run", ...files, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`],
    { cwd: API, stdio: ["ignore", log, log], env: { ...process.env, TZ: "UTC" } });
  closeSync(log);
  const cases = existsSync(report) ? (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []) : [];
  const failed = cases.filter((one) => one.status === "failed");
  return { status: done.status ?? 1, ran: cases.length, passed: cases.filter((one) => one.status === "passed").length, failed: failed.length, first: failed.map((one) => one.fullName.slice(0, 90)).slice(0, 3).join(" | ") };
}

let worst = 0;
const control = run(`control-${part}`);
if (control.status !== 0 || control.passed === 0 || control.passed !== control.ran) { say(`control FAILED: ${String(control.ran)} ran, ${String(control.failed)} failed ${control.first}`); process.exit(1); }
say(`control passed ${String(control.ran)}`);
for (const name of names) {
  const { file, from, to } = faults[name], path = join(ROOT, file), text = readFileSync(path, "utf8"), at = text.indexOf(from);
  if (at < 0 || text.includes(from, at + 1)) { say(`${name} unclear the text to change is ${at < 0 ? "not found" : "found more than once"}`); worst = 1; continue; }
  writeFileSync(path, text.slice(0, at) + to + text.slice(at + from.length));
  const r = run(`fault-${name}`);
  writeFileSync(path, text);
  // A migration that no longer runs at all leaves every case unrun: that proves nothing about the rule.
  if (r.failed > 0 && r.passed > 0) say(`${name} killed ${String(r.failed)} of ${String(r.ran)}: ${r.first}`);
  else if (r.status === 0 && r.passed === control.passed) say(`${name} SURVIVED ${String(r.ran)}`);
  else { say(`${name} unclear ${String(r.passed)} passed, ${String(r.failed)} failed of ${String(r.ran)}: the migration did not run, or the tests did not`); worst = 1; }
}
fresh();
say(`part ${part} done`);
process.exit(worst);
