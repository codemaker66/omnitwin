#!/usr/bin/env bash
# The everyday jobs walked in a browser on the whole running product, finding a client among them: once each on a fresh stack, as .github/workflows/journeys.yml walks them. Twice within a minute from one address meets the API's limit of 100 requests a minute.
source "$(dirname "$0")/../lab.sh"
failed=0
cd "$GITHUB_WORKSPACE" || exit 1; timed suites_db > /dev/null || exit 1; createdb -p 55477 venviewer_journeys_test || exit 1
unset PGHOST PGPORT PGUSER PGPASSWORD; export VENVIEWER_JOURNEYS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test JOURNEYS_STARTED_AT=$(date +%s)
export JOURNEYS_COMMIT=${GITHUB_SHA:-} JOURNEYS_EVIDENCE="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
timed pnpm --filter @omnitwin/types build > "$LAB/logs/types.log" 2>&1 || exit 1; timed chromium_in || exit 1
timed pnpm --filter @omnitwin/api journeys:stack --check > "$LAB/logs/journeys-check.log" 2>&1 || { tail -30 "$LAB/logs/journeys-check.log"; exit 1; }
setsid pnpm --filter @omnitwin/api journeys:stack > "$LAB/logs/journeys-stack.log" 2>&1 & STACK=$!
for _ in $(seq 1 120); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; kill -0 $STACK 2> /dev/null || break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null || { echo "the stack was not ready"; tail -30 "$LAB/logs/journeys-stack.log"; exit 1; }
walk() { timed timeout "$1" pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts "${@:2}"; }
walk 600 && echo "JOURNEYS all walked" || { echo "JOURNEYS FAILED"; failed=1; }
(cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs) || failed=1
cp -r packages/web/journeys-report "$LAB/results/" 2> /dev/null; kill -TERM -- -$STACK 2> /dev/null
[ $failed -eq 0 ] && echo "WALK all as expected" || echo "WALK FAILED"; exit $failed
