#!/usr/bin/env bash
# The reviews desk with one mistake planted: a client's day as wide as it likes. Its browser case has to see that the hall's name is crushed.
# Exit 1: caught (one case red, the others right). Exit 0: not caught, or it could not be planted.
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "only on a hosted runner: it changes a file of the checkout"; exit 0; fi
CSS=packages/web/src/components/dashboard/reviews/ReviewsDesk.css
sed -i 's/ max-width: 172px;//' "$CSS"
if git diff --quiet -- "$CSS"; then echo "the mistake does not fit"; exit 0; fi
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB_OUT/desk-mistake-build.log" 2>&1 || { echo "the app could not be built"; exit 0; }
REPORT="$LAB_OUT/desk-mistake.json"
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 E2E_WEB_SERVER=built E2E_WARM_UP=1
PLAYWRIGHT_JSON_OUTPUT_NAME="$REPORT" xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e e2e/reviews-desk.spec.ts --retries=0 --update-snapshots=none --reporter=json > /dev/null 2>&1
git checkout --quiet -- "$CSS"
node -e '
const report = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const { expected, unexpected, skipped } = report.stats;
console.log(`right ${expected}, red ${unexpected}, skipped ${skipped}, faults outside a case ${report.errors.length}`);
const each = (suite) => [...suite.specs, ...(suite.suites ?? []).flatMap(each)];
for (const spec of report.suites.flatMap(each)) for (const test of spec.tests) for (const one of test.results) if (one.status !== "passed") console.log(`${spec.title}: ${one.status}: ${(one.error?.message ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n").slice(0, 6).join(" | ")}`);
process.exit(unexpected > 0 && expected > 0 && report.errors.length === 0 ? 0 : 1);
' "$REPORT" && { echo "caught"; exit 1; }
echo "NOT CAUGHT, or unclear"
exit 0
