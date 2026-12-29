// Finishes the report of a journeys run and says whether the run was complete.
//
//   node --experimental-strip-types scripts/journeys-report.mjs
//
// Run it after `playwright test -c playwright.journeys.config.ts`, whatever that exited with. It reads
// Playwright's own JSON report of the run (journeys-report/playwright.json), the rows the journeys wrote as
// each finished (journeys-report/journeys.json), the journey files and the committed targets
// (e2e/journeys/targets.json), and then:
//
//   - writes journeys-report/journeys.json again with one row for each of the twenty-one jobs: measured against
//     its target where a journey passed, "fail" where a journey did not, "not-built" where none is written;
//   - prints the same as a table, measured against target, and on GitHub adds it to the run's summary;
//   - exits 1 unless the run was complete: exactly one case in each journey file, run once and passed, with
//     nothing skipped, set aside, focused or retried; every journey file in the journeys folder itself, none in a
//     folder inside it; and a journey for every job whose path the targets file pins.
//
// The rules themselves are in e2e/journeys/support/scoreboard.ts, which the journeys also read, and are held
// by e2e/journeys/instrument/scoreboard.check.ts. --report and --journeys name other folders, for those checks.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  casesOf, completenessProblems, parseTargets, reportMarkdown, reportRows, reportTable, runErrors, setAsideWord,
} from "../e2e/journeys/support/scoreboard.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");

function option(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at === -1) return fallback;
  const value = process.argv[at + 1];
  if (value === undefined) throw new Error(`${name} needs a folder`);
  return resolve(value);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function main() {
  const journeys = option("--journeys", join(WEB, "e2e", "journeys"));
  const report = option("--report", join(WEB, "journeys-report"));
  const run = { evidence: process.env.JOURNEYS_EVIDENCE ?? "a local run", commit: process.env.JOURNEYS_COMMIT ?? "local" };
  const targets = parseTargets(readJson(join(WEB, "e2e", "journeys", "targets.json")));
  // Every journey file under the journeys folder, folders inside it included, as a path from it with forward slashes.
  const files = readdirSync(journeys, { recursive: true }).map((name) => String(name).replace(/\\/gu, "/"))
    .filter((name) => name.endsWith(".journey.ts")).sort();
  const pinned = targets.filter((job) => job.pin !== null).map((job) => job.n);

  const problems = [];
  for (const file of files) {
    const word = setAsideWord(readFileSync(join(journeys, file), "utf8"));
    if (word !== null) problems.push(`${file}: its source says "${word}"; a journey's one case always runs, once`);
  }

  let cases = [];
  let errors = 0;
  const playwrightReport = join(report, "playwright.json");
  if (!existsSync(playwrightReport)) {
    problems.push("the run left no report of its cases (journeys-report/playwright.json), so nothing shows that any journey ran");
  } else {
    const whole = readJson(playwrightReport);
    cases = casesOf(whole);
    errors = runErrors(whole);
  }
  problems.push(...completenessProblems({ files, cases, errors, pinned }));

  const rowsFile = join(report, "journeys.json");
  const measured = existsSync(rowsFile) ? readJson(rowsFile) : [];
  if (!Array.isArray(measured)) throw new Error("journeys-report/journeys.json does not hold a list of rows");
  const rows = reportRows({ targets, files, cases, measured, run });
  mkdirSync(report, { recursive: true });
  writeFileSync(rowsFile, `${JSON.stringify(rows, null, 2)}\n`);

  const failed = rows.filter((row) => row.status === "fail");
  const passed = rows.filter((row) => row.status === "pass").length;
  const lines = [
    reportTable(rows),
    "",
    `${String(passed)} of ${String(rows.length)} jobs pass inside their targets; ${String(files.length)} have a journey. Commit ${run.commit}, ${run.evidence}.`,
    ...failed.map((row) => `Job ${String(row.n)} (${row.job}) fails: ${row.reasons.join("; ")}`),
    ...(problems.length === 0 ? ["The run is complete: one case in each journey file, run once and passed."] : ["The run is not complete:", ...problems.map((problem) => `  - ${problem}`)]),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);

  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== "") {
    const started = Number(process.env.JOURNEYS_STARTED_AT);
    const elapsed = Number.isFinite(started) && started > 0 ? Math.max(0, Math.round(Date.now() / 1000 - started)) : null;
    appendFileSync(summary, [
      "## Journeys: measured against target",
      "",
      reportMarkdown(rows),
      "",
      `${String(passed)} of ${String(rows.length)} jobs pass inside their targets; ${String(files.length)} have a journey. Commit \`${run.commit}\`.`,
      ...(failed.length === 0 ? [] : ["", ...failed.map((row) => `- Job ${String(row.n)} (${row.job}) fails: ${row.reasons.join("; ")}`)]),
      "",
      problems.length === 0 ? "The run is complete: one case in each journey file, run once and passed." : `The run is not complete:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
      ...(elapsed === null ? [] : ["", `The job had run for ${String(Math.floor(elapsed / 60))} min ${String(elapsed % 60)} s when this report was written.`]),
      "",
    ].join("\n"));
  }

  return problems.length === 0 && failed.length === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`The journeys report could not be written: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
