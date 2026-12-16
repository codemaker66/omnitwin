#!/usr/bin/env bash
# The phase layout suite on a database of its own. Its guard takes only a loopback database named
# omnitwin_timeline_0060_*, and it migrates and seeds that database itself, so each run is given a fresh one beside
# the job's platform database on the same disposable server. Run from the repository root:
#   bash .audit-lab/phase-suite.sh <name> [vitest arguments]
set -u
DB="omnitwin_timeline_0060_$1"; shift
PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc \
  --set=ON_ERROR_STOP=1 --command="CREATE DATABASE $DB" || exit 3
cd packages/api || exit 3
VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55477/$DB" \
  npx vitest run --reporter=verbose src/__tests__/phase-layout-snapshot-postgres.test.ts "$@"
