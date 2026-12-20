// How a browser run ended: its counts, then every case that failed, or passed only on a later try, with where it is.
import { readFileSync } from "node:fs";
let report;
try { report = JSON.parse(readFileSync(process.argv[2], "utf8")); } catch (error) { console.log(`no report: ${error.message}`); process.exit(0); }
const rows = [];
const walk = (suite, above) => {
  const at = suite.title && suite.title !== suite.file ? [...above, suite.title] : above;
  for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
    const last = test.results?.at(-1);
    const why = (test.results ?? []).map((result) => result.error?.message ?? "").find((text) => text !== "") ?? "";
    rows.push({ status: test.status, where: `${spec.file}:${spec.line}`, title: [...at, spec.title].join(" > "), tries: test.results?.length ?? 0,
      ms: last?.duration ?? 0, why: why.replace(/\u001b\[[0-9;]*m/g, "").split("\n")[0].slice(0, 200) });
  }
  for (const inner of suite.suites ?? []) walk(inner, at);
};
for (const suite of report.suites ?? []) walk(suite, []);
const count = (status) => rows.filter((row) => row.status === status).length;
console.log(`cases ${rows.length}: passed ${count("expected")}, failed ${count("unexpected")}, passed on a later try ${count("flaky")}, skipped ${count("skipped")}`);
for (const row of rows.filter((entry) => entry.status === "unexpected" || entry.status === "flaky")) {
  console.log(`${row.status === "flaky" ? "LATER TRY" : "FAILED"}: ${row.where}; ${row.title}; ${row.why.replaceAll("|", "/")}`);
}
