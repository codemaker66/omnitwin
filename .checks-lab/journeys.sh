#!/usr/bin/env bash
# House checks lab: the repository's own journeys, as its Journeys workflow runs them, on the second disposable PostgreSQL
# that platform-database.sh starts (the stack accepts that one address only). Hosted runner only.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
export PGPASSWORD=postgres
psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=venviewer_platform_test --no-psqlrc --quiet --command="DROP DATABASE IF EXISTS venviewer_journeys_test WITH (FORCE)" --command="CREATE DATABASE venviewer_journeys_test" || exit 5
export VENVIEWER_JOURNEYS_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test"
JOURNEYS_COMMIT=$(git rev-parse HEAD); export JOURNEYS_COMMIT JOURNEYS_EVIDENCE=lab JOURNEYS_STARTED_AT; JOURNEYS_STARTED_AT=$(date +%s)
pnpm --filter @omnitwin/types build || exit 6
[ "${NAME:-real}" = real ] && { pnpm --filter @omnitwin/api journeys:stack --check || { echo "the stack's own check failed"; exit 7; }; }
[ "${DAYS_ON:-0}" = 0 ] || export NODE_OPTIONS="--import file://$PWD/.checks-lab/another-day.mjs" DAYS_ON
setsid pnpm --filter @omnitwin/api journeys:stack > "$LAB_OUT/journeys-stack-${NAME:-real}.log" 2>&1 &
STACK=$!; unset NODE_OPTIONS
for _ in $(seq 1 150); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null || { echo "the stack was not ready"; tail -n 60 "$LAB_OUT/journeys-stack-${NAME:-real}.log"; exit 8; }
pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts ${ONLY:-}; RAN=$?
( cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs ); SAID=$?
cp -r packages/web/journeys-report "$LAB_OUT/journeys-report-${NAME:-real}" 2> /dev/null; cp -r packages/web/test-results/journeys "$LAB_OUT/journeys-results-${NAME:-real}" 2> /dev/null
kill -TERM -- "-$STACK" 2> /dev/null
echo "journeys: the run ended $RAN, its report $SAID"
grep -h 'today anchored' "$LAB_OUT/journeys-stack-${NAME:-real}.log"
sleep 3
[ "$RAN" = 0 ] && { [ "$SAID" = 0 ] || [ -n "${ONLY:-}" ]; }
