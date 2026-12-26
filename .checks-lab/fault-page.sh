#!/usr/bin/env bash
# One fault of faults.json against the browser cases of packages/web/e2e (run from the root).
#   bash .checks-lab/fault-page.sh <fault name> <spec, relative to packages/web>
# Exit 1: the fault was killed: every case ran, at least one failed, and at least one was right (so the page was built). Exit 0: it survived, or could not be planted.
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "this runs only on a hosted runner: putting the checkout back discards every change under packages/"; exit 0; fi
NAME="$1"; SPEC="$2"
node .checks-lab/plant.mjs "$NAME" || exit 0
REPORT="$LAB_OUT/page-fault-$NAME.json"
(cd packages/web && PLAYWRIGHT_JSON_OUTPUT_NAME="$REPORT" E2E_START_SERVER=false E2E_BASE_URL=http://127.0.0.1:49123 timeout --kill-after=10 300 node ./node_modules/@playwright/test/cli.js test "$SPEC" --reporter=json --workers=1 --retries=0 --update-snapshots=none); echo "playwright exit $?"
git checkout --quiet -- packages
if [ -n "$(git status --porcelain -- packages)" ]; then echo "the checkout could not be put back"; exit 0; fi
node -e '
const report = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const { expected, unexpected, skipped, flaky } = report.stats;
console.log(`right ${expected}, red ${unexpected}, skipped ${skipped}, flaky ${flaky}, faults outside a case ${report.errors.length}`);
const each = (suite) => [...suite.specs, ...(suite.suites ?? []).flatMap(each)];
for (const spec of report.suites.flatMap(each)) for (const test of spec.tests) for (const one of test.results) if (one.status !== "passed") console.log(`${spec.title}: ${one.status}: ${(one.error?.message ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n").slice(0, 6).join(" | ")}`);
process.exit(unexpected > 0 && expected > 0 && skipped === 0 && report.errors.length === 0 ? 0 : 1);
' "$REPORT" && { echo "$NAME killed"; exit 1; }
echo "$NAME SURVIVED or unclear"
exit 0
