#!/usr/bin/env bash
# House checks lab: the repository's own journeys, as its Journeys workflow runs them, on the second disposable PostgreSQL
# that platform-database.sh starts (the stack accepts that one address only). Hosted runner only.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
export PGPASSWORD=postgres
psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=venviewer_platform_test --no-psqlrc --quiet --command="CREATE DATABASE venviewer_journeys_test" || exit 5
export VENVIEWER_JOURNEYS_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test"
JOURNEYS_COMMIT=$(git rev-parse HEAD); export JOURNEYS_COMMIT JOURNEYS_EVIDENCE=lab JOURNEYS_STARTED_AT; JOURNEYS_STARTED_AT=$(date +%s)
pnpm --filter @omnitwin/types build || exit 6
pnpm --filter @omnitwin/api journeys:stack --check || { echo "the stack's own check failed"; exit 7; }
setsid pnpm --filter @omnitwin/api journeys:stack > "$LAB_OUT/journeys-stack.log" 2>&1 &
STACK=$!
for _ in $(seq 1 150); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null || { echo "the stack was not ready"; tail -n 60 "$LAB_OUT/journeys-stack.log"; exit 8; }
pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts; RAN=$?
( cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs ); SAID=$?
cp -r packages/web/journeys-report "$LAB_OUT/" 2> /dev/null
kill -TERM -- "-$STACK" 2> /dev/null
echo "journeys: the run ended $RAN, its report $SAID"
[ "$RAN" = 0 ] && [ "$SAID" = 0 ]
