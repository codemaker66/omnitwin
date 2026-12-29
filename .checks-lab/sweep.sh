#!/usr/bin/env bash
# The suites with a database of their own that read what keeps a visitor's plan; with a name, with that mistake planted first.
#   bash .checks-lab/sweep.sh [fault]      Exit 0 when every case passed.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || exit 4
U=postgresql://postgres:postgres@127.0.0.1:55476
for d in venviewer_route_atomicity_test venviewer_visitor_plan_test venviewer_supplier_records_test; do
  PGPASSWORD=postgres psql -q -h 127.0.0.1 -p 55476 -U postgres -c "CREATE DATABASE $d" 2>/dev/null
done
[ $# -eq 0 ] || node .checks-lab/plant.mjs "$1" || exit 0
REPORT="$LAB_OUT/sweep-${1:-as-it-is}.json"
(cd packages/api && VENVIEWER_ROUTE_TEST_DATABASE_URL=$U/venviewer_route_atomicity_test VENVIEWER_VISITOR_PLAN_TEST_DATABASE_URL=$U/venviewer_visitor_plan_test \
  VENVIEWER_SUPPLIER_RECORDS_TEST_DATABASE_URL=$U/venviewer_supplier_records_test \
  node node_modules/vitest/vitest.mjs run src/__tests__/preview-sweep-kept-postgres.test.ts src/__tests__/preview-sweep-postgres.test.ts src/__tests__/plan-view-links-postgres.test.ts \
  --maxWorkers=1 --reporter=verbose --reporter=json --outputFile.json="$REPORT")
node .checks-lab/report.mjs "$REPORT" 3 pass; said=$?
git checkout --quiet -- packages
exit $said
