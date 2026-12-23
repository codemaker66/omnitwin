// House checks lab: the faults in the migration itself. Only a database built from the faulty migration can show them,
// so for each one the disposable platform database is thrown away and built again from the checkout's migrations with
// that one fault planted, and the suites named are run on it. The lines read as those of run.mjs.
//   node .checks-lab/migration-faults.mjs <the part's results file> <list of test files> <fault> [<fault> ...]
// Hosted runner only: the server it empties was started by platform-database.sh on this runner and holds nothing else.
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const [results = "", list = "", ...names] = process.argv.slice(2);
const OUT = process.env.LAB_OUT ?? "";
const LIMIT_S = 240;
const say = (line) => { console.log(line); appendFileSync(results, `${line}\n`); };
const files = readFileSync(join(".checks-lab", list), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
const faults = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"));

/** Runs a command with its output in a log file. Returns its exit status. */
function run(command, args, log) {
  const out = openSync(join(OUT, log), "a");
  const done = spawnSync(command, args, { stdio: ["ignore", out, out], env: { ...process.env, TZ: "UTC" } });
  closeSync(out);
  return done.status ?? 1;
}

/** One statement on the platform server, outside the platform database. */
function sql(statement, log) {
  const args = ["--host=127.0.0.1", "--port=55477", "--username=postgres", "--dbname=postgres", "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", `--command=${statement}`];
  const out = openSync(join(OUT, log), "a");
  const done = spawnSync("psql", args, { stdio: ["ignore", out, out], env: { ...process.env, PGPASSWORD: "postgres" } });
  closeSync(out);
  return done.status === 0;
}

/** The suites on a database built from the migrations as they stand on disk now. */
function onAFreshDatabase(name) {
  const log = `${name}.log`;
  const report = join(OUT, `${name}.json`);
  rmSync(report, { force: true });
  if (!sql("DROP DATABASE IF EXISTS venviewer_platform_test WITH (FORCE)", log) || !sql("CREATE DATABASE venviewer_platform_test", log)) {
    return { ran: 0, failed: 0, skipped: 0, first: "the database could not be made again" };
  }
  const status = run("timeout", ["--kill-after=10", String(LIMIT_S), "bash", ".checks-lab/platform-database.sh", "bash", "-c",
    "cd packages/api && exec node node_modules/vitest/vitest.mjs run \"$@\"", "suites", ...files, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], log);
  if (!existsSync(report)) return { ran: 0, failed: 0, skipped: 0, first: `no report was written (exit ${String(status)})` };
  const cases = (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []);
  const bad = cases.filter((one) => one.status === "failed");
  return {
    ran: cases.length, failed: bad.length, skipped: cases.filter((one) => one.status !== "passed" && one.status !== "failed").length,
    first: bad.map((one) => one.fullName.slice(0, 160)).slice(0, 3).join(" | "),
  };
}

// The server is started here when no step before has started it.
if (run("bash", [".checks-lab/platform-database.sh", "--unmigrated", "true"], "migration-faults-server.log") !== 0) { say("migration faults: the server could not be started"); process.exit(1); }
const control = onAFreshDatabase("migration-control");
if (control.ran === 0 || control.failed > 0 || control.skipped > 0) {
  say(`migration control FAILED: ${String(control.ran)} ran, ${String(control.failed)} failed, ${String(control.skipped)} skipped ${control.first}`);
  process.exit(1);
}
say(`migration control passed ${String(control.ran)}, on a database built from nothing`);
let worst = 0;
for (const name of names) {
  const fault = faults[name];
  if (fault === undefined) { say(`${name} unclear no fault of that name`); worst = 1; continue; }
  const text = readFileSync(fault.file, "utf8");
  const at = text.indexOf(fault.from);
  if (at < 0 || text.indexOf(fault.from, at + 1) >= 0) { say(`${name} unclear the text to change is ${at < 0 ? "not found" : "found more than once"}`); worst = 1; continue; }
  writeFileSync(fault.file, text.slice(0, at) + fault.to + text.slice(at + fault.from.length));
  const r = onAFreshDatabase(`fault-${name}`);
  writeFileSync(fault.file, text);
  if (readFileSync(fault.file, "utf8") !== text) { say("!!! the migration could not be put back: stopped"); process.exit(1); }
  if (r.ran === 0) { say(`${name} unclear ${r.first}`); worst = 1; } else if (r.failed > 0) say(`${name} killed ${String(r.failed)} of ${String(r.ran)}: ${r.first}`);
  else if (r.skipped > 0) { say(`${name} unclear ${String(r.skipped)} of ${String(r.ran)} cases did not start: see its log`); worst = 1; }
  else { say(`${name} SURVIVED ${String(r.ran)}`); worst = 1; }
}
// What comes after this finds no database built from a faulty migration.
if (!sql("DROP DATABASE IF EXISTS venviewer_platform_test WITH (FORCE)", "migration-faults-end.log") || !sql("CREATE DATABASE venviewer_platform_test", "migration-faults-end.log")) worst = 1;
process.exit(worst);
