#!/usr/bin/env bash
# The home's database suite on this runner's disposable PostgreSQL; with a name, with that mistake planted first.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || exit 4
PGPASSWORD=postgres psql -q -h 127.0.0.1 -p 55476 -U postgres -c "CREATE DATABASE venviewer_route_atomicity_test" 2>/dev/null
[ $# -eq 0 ] || node .checks-lab/plant.mjs "$1" || exit 0
[ "${1:-}" != the-first-answer-counts ] || sed -i 's/isNull, max, notInArray/isNull, min, notInArray/' packages/api/src/services/client-home.ts
(cd packages/api && VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test node node_modules/vitest/vitest.mjs run src/__tests__/client-home-postgres.test.ts src/__tests__/untitled-event-reads-postgres.test.ts --maxWorkers=1 --reporter=verbose); said=$?
git checkout --quiet -- packages
exit $said
