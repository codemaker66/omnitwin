// House checks lab: runs one part of plan.json on a hosted runner. Never anywhere else, because putting the
// file back after a planted fault writes over it.
//   node .checks-lab/run.mjs <part>
// plan.json: { "parts": { "<n>": { "steps": [ ... ], "faults": { "against": "<list file>", "names": [ ... ] } } } }
//   a step is { "name", "dir", "run" } (a command line) or { "name", "tests": "<list file>", "workers": <n> }
//   (a Vitest run of the files named there, relative to packages/web, or to packages/<pkg> when the step or the
//   faults block names "pkg", with a JSON report). With "old": { "commit",
//   "paths" } those files are first taken as that public commit has them, and put back afterwards; with "expect":
//   "fail" the step is right only when it fails (a new test on the code before its change). With "times": <n> the files
//   are run that many times over, with "busy": <n> processes spinning beside them, so that a case that is only usually
//   right shows itself on a slow machine; one line says how many of the runs had a failure.
//   A faults block with "only": "<words>" runs just the cases whose names hold them.
// faults.json: { "<name>": { "file": "<path from the root>", "from": "<exact text, found once>", "to": "<text>" } }
// Writes to $LAB_OUT: results-<part>.txt (one line per step and per fault), a log for each, and the JSON reports.
// A fault's line reads "<name> killed <failed> of <ran>: <first cases>", "<name> killed by the time limit (<n> s)",
// "<name> SURVIVED <ran>" or "<name> unclear <why>", after a control line for the same files with nothing planted.
// A fault can make the page work without end, which no test's own time limit can interrupt: the run is then stopped
// from outside after TIME_LIMIT_S, many times what the same files need with nothing planted.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const part = process.argv[2] ?? "";
const OUT = process.env.LAB_OUT ?? "";
const ROOT = process.cwd();
const WEB = join(ROOT, "packages", "web");
const plan = JSON.parse(readFileSync(".checks-lab/plan.json", "utf8"));
const mine = plan.parts[part];
const results = join(OUT, `results-${part}.txt`);
writeFileSync(results, "");
const say = (line) => { console.log(line); appendFileSync(results, `${line}\n`); };
if (mine === undefined) { say(`part ${part}: nothing to do`); process.exit(0); }

const TIME_LIMIT_S = 180;
const listed = (file) => readFileSync(join(".checks-lab", file), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");

/** Runs a command with its output in a log file. Returns its exit status. */
function run(command, args, cwd, log) {
  const out = openSync(join(OUT, log), "w");
  const done = spawnSync(command, args, { cwd, stdio: ["ignore", out, out], env: { ...process.env, TZ: "UTC" } });
  closeSync(out);
  return done.status ?? 1;
}

/** Vitest over the files given, stopped with everything it started after `limit` seconds (0: never). Returns
 *  { status, ran, failed, other, files, first, stopped }. */
function vitest(files, name, workers, limit = 0, pkg = "web", only = undefined) {
  const DIR = join(ROOT, "packages", pkg);
  const report = join(OUT, `${name}.json`);
  // GNU timeout runs the command in a process group of its own and ends the whole group.
  const status = run(limit > 0 ? "timeout" : process.execPath, [...(limit > 0 ? ["--kill-after=10", String(limit), process.execPath] : []), "node_modules/vitest/vitest.mjs", "run", ...files, ...(only === undefined ? [] : ["-t", only]), `--maxWorkers=${String(workers)}`, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], DIR, `${name}.log`);
  if (limit > 0 && (status === 124 || status === 137)) return { status, ran: 0, failed: 0, other: 0, files: 0, first: "", stopped: true };
  if (!existsSync(report)) return { status, ran: 0, failed: 0, other: 0, files: 0, first: "no report was written" };
  const suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? [];
  const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
  const bad = cases.filter((one) => one.status === "failed");
  return {
    status, ran: cases.length, failed: bad.length, other: cases.filter((one) => one.status !== "passed" && one.status !== "failed").length,
    files: suites.filter((suite) => (suite.assertionResults ?? []).length > 0).length,
    first: bad.map((one) => one.fullName.slice(0, 90)).slice(0, 3).join(" | "),
  };
}

const git = (...args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
const changed = () => git("status", "--porcelain", "--", "packages", "tools").stdout.trim();
// This set plants its mistakes in a tool, outside packages/: the file is written back as it was read.
let held;
const putBack = () => { if (held !== undefined) { writeFileSync(held.path, held.text); held = undefined; } };

say(`commit ${git("rev-parse", "HEAD").stdout.trim()} on ${process.env.RUNNER_OS ?? "?"} ${process.env.RUNNER_ARCH ?? "?"}, Node ${process.version}`);
let worst = 0;
for (const step of mine.steps ?? []) {
  if (step.old !== undefined) {
    // One public commit, or several, each with the files taken from it.
    const got = [step.old].flat().every(({ commit, paths }) => git("fetch", "--quiet", "--depth=1", "origin", commit).status === 0 && git("checkout", "--quiet", "FETCH_HEAD", "--", ...paths).status === 0);
    if (!got) { say(`${step.name} unclear the old files could not be taken`); worst = 1; putBack(); continue; }
  }
  const right = (status) => (step.expect === "fail" ? status !== 0 : status === 0);
  const began = Date.now();
  const took = () => `${String(Math.round((Date.now() - began) / 1000))} s`;
  if (step.times !== undefined) {
    const files = listed(step.tests);
    const hogs = Array.from({ length: step.busy ?? 0 }, () => spawn(process.execPath, ["-e", "for (;;);"], { stdio: "ignore" }));
    const bad = [];
    let cases = 0;
    for (let n = 1; n <= step.times; n += 1) {
      const r = vitest(files, `${step.name}-${String(n)}`, step.workers ?? 4, 0, step.pkg ?? "web");
      cases = Math.max(cases, r.ran);
      if (r.status !== 0 || r.files !== files.length) bad.push(`run ${String(n)}: ${String(r.failed)} failed ${r.first}`);
    }
    for (const hog of hogs) hog.kill("SIGKILL");
    say(`${step.name} ${String(step.times)} runs of ${String(files.length)} files, ${String(cases)} cases, beside ${String(hogs.length)} busy processes: ${String(bad.length)} with a failure (${took()}) ${bad.slice(0, 6).join(" | ")}`);
    if (bad.length > 0) worst = 1;
  } else if (step.tests !== undefined) {
    const files = listed(step.tests);
    const r = vitest(files, step.name, step.workers ?? 4, 0, step.pkg ?? "web");
    say(`${step.name} exit=${String(r.status)}: ${String(r.files)} files of ${String(files.length)} asked, ${String(r.ran)} cases: ${String(r.ran - r.failed - r.other)} passed, ${String(r.failed)} failed, ${String(r.other)} other (${took()})${r.first === "" ? "" : ` ${r.first}`}`);
    if (!right(r.status) || r.files !== files.length) worst = 1;
  } else {
    const status = run("bash", ["-c", step.run], resolve(ROOT, step.dir ?? "."), `${step.name}.log`);
    say(`${step.name} exit=${String(status)} (${took()})`);
    if (!right(status)) worst = 1;
  }
  if (step.old !== undefined) putBack();
}

if (mine.faults !== undefined) {
  const against = listed(mine.faults.against);
  const faults = JSON.parse(readFileSync(".checks-lab/faults.json", "utf8"));
  const workers = mine.faults.workers ?? 4;
  // "fresh": "<database>": a mistake in a migration shows only where that migration is still to run, so each run
  // is given that database empty, and its suites migrate it themselves. The job's own PostgreSQL, on 55476.
  const anew = () => {
    if (mine.faults.fresh === undefined) return;
    const sql = (words) => spawnSync("psql", ["--host=127.0.0.1", "--port=55476", "--username=postgres", "--dbname=postgres", "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", `--command=${words}`], { env: { ...process.env, PGPASSWORD: "postgres" }, encoding: "utf8" });
    for (const words of [`DROP DATABASE IF EXISTS ${mine.faults.fresh} WITH (FORCE)`, `CREATE DATABASE ${mine.faults.fresh}`]) {
      const done = sql(words);
      if (done.status !== 0) { say(`no empty database: ${done.stderr}`); process.exit(1); }
    }
  };
  anew();
  const faultPkg = mine.faults.pkg ?? "web";
  const control = vitest(against, `control-${part}`, workers, 0, faultPkg, mine.faults.only);
  if (control.status !== 0 || control.failed > 0 || control.ran === 0) {
    say(`control FAILED: ${String(control.ran)} ran, ${String(control.failed)} failed ${control.first}`);
    process.exit(1);
  }
  say(`control passed ${String(control.ran)}`);
  for (const name of mine.faults.names) {
    const fault = faults[name];
    if (fault === undefined) { say(`${name} unclear no fault of that name`); worst = 1; continue; }
    const path = join(ROOT, fault.file);
    const text = readFileSync(path, "utf8");
    const at = text.indexOf(fault.from);
    if (at < 0 || text.indexOf(fault.from, at + 1) >= 0) { say(`${name} unclear the text to change is ${at < 0 ? "not found" : "found more than once"}`); worst = 1; continue; }
    held = { path, text };
    writeFileSync(path, text.slice(0, at) + fault.to + text.slice(at + fault.from.length));
    if (changed() === "") { say(`${name} unclear nothing changed`); worst = 1; continue; }
    anew();
    const r = vitest(against, `fault-${name}`, workers, TIME_LIMIT_S, faultPkg, mine.faults.only);
    putBack();
    if (r.stopped === true) say(`${name} killed by the time limit (${String(TIME_LIMIT_S)} s)`);
    else if (r.ran === 0) { say(`${name} unclear ${r.first}`); worst = 1; } else if (r.failed > 0) say(`${name} killed ${String(r.failed)} of ${String(r.ran)}: ${r.first}`);
    else if (r.ran < control.ran) { say(`${name} unclear ${String(r.ran)} of the control's ${String(control.ran)} cases ran: a file did not load`); worst = 1; }
    else if (r.other > control.other) { say(`${name} unclear ${String(r.other - control.other)} of the control's ${String(control.ran)} cases never ran: a worker ended (out of memory, or a crash)`); worst = 1; }
    else if (r.status !== 0) { say(`${name} unclear no case failed and the run ended ${String(r.status)}: an error outside the cases`); worst = 1; }
    else say(`${name} SURVIVED ${String(r.ran)}`);
    if (changed() !== "") { say("!!! the checkout could not be put back: stopped"); process.exit(1); }
  }
  // Whatever plays next must not meet the last mistake's tables.
  anew();
}
say(`part ${part} done`);
process.exit(worst);
