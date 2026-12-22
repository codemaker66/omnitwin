// Checks lab: the review history route's access rule with a fault planted in it. Run from the repository root after
// the platform PostgreSQL gate has migrated its database, with 127.0.0.1:55477 forwarded to the lab's PostgreSQL.
// It runs the review loop file once as it is (every case must pass), then once with the history route's access check
// taken out: right only when the history access case fails and every other case passes.
//   node .checks-lab/api-history-fault.mjs
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.LAB_OUT ?? ".";
const ROUTE = "packages/api/src/routes/configuration-reviews.ts";
const FILE = "src/__tests__/configuration-review-loop-postgres.test.ts";
const CASE = "the venue's note is read by the layout's owner and its venue's floor, and by no other client or venue";
const FROM = [
  "    if (!canAccessResource(request.user, config.userId, config.venueId)) {",
  "      return reply.status(403).send({ error: \"Insufficient permissions\", code: \"FORBIDDEN\" });",
  "    }",
  "",
  "    // LEFT JOIN users",
].join("\n");
const TO = "    // LEFT JOIN users";

function run(name) {
  const report = join(OUT, `${name}.json`);
  const done = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", FILE, "--maxWorkers=1", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], {
    cwd: "packages/api", encoding: "utf8", maxBuffer: 1e8,
    env: { ...process.env, TZ: "UTC", NODE_ENV: "test", VENVIEWER_PLATFORM_TEST_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test" },
  });
  writeFileSync(join(OUT, `${name}.log`), `${done.stdout ?? ""}${done.stderr ?? ""}`);
  const cases = (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []);
  return { failed: cases.filter((one) => one.status === "failed").map((one) => one.title), passed: cases.filter((one) => one.status === "passed").length, ran: cases.length };
}

const control = run("api-history-control");
console.log(`control: ${String(control.passed)} of ${String(control.ran)} passed${control.failed.length > 0 ? `; failed: ${control.failed.join(" | ")}` : ""}`);
const source = readFileSync(ROUTE, "utf8");
if (source.split(FROM).length !== 2) { console.log("the access check to take out is not found exactly once"); process.exit(1); }
writeFileSync(ROUTE, source.replace(FROM, TO));
let planted;
try { planted = run("api-history-open-to-any-client"); } finally { writeFileSync(ROUTE, source); }
console.log(`history-open-to-any-client: ${String(planted.failed.length)} of ${String(planted.ran)} failed: ${planted.failed.join(" | ")}`);
const killedByItsCase = planted.failed.length === 1 && planted.failed[0] === CASE;
const controlClean = control.ran > 0 && control.failed.length === 0 && control.passed === control.ran && control.failed.length === 0;
console.log(killedByItsCase && controlClean ? "history-open-to-any-client killed by its own case, control clean" : "NOT PROVEN");
process.exit(killedByItsCase && controlClean ? 0 : 1);
