#!/usr/bin/env bash
# Bridge checks lab: one fault of faults.json against API test files on the runner's own PostgreSQL (run from the root).
#   bash .checks-lab/fault.sh <fault name> <fresh|same> <file relative to packages/api>...
# With FAULT_PKG=<package> in the environment the files are that package's.
# fresh: the platform test database is dropped, made again and migrated from the checkout WITH the fault in it. A fault
#        in a migration needs this: a migration that has been applied is never applied again, so the fault reaches only
#        a database made after it. The database is LEFT as the fault made it: the next fresh step makes its own, and
#        the plan makes it clean again after the last one (fresh-platform-db.mjs), before anything else reads it.
# same:  the databases are left as they are (a fault in the API's own code, or in a test's own table).
# Exit 1: the fault was killed (every file ran, none was skipped, and a case failed), or the run had to be stopped at
# the time limit. Exit 0: it survived, or it could not be planted, or the database could not be made with it, or the
# checkout could not be put back. A step that expects failure therefore reports each of those as not right.
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "this runs only on a hosted runner: putting the checkout back discards every change under packages/ and docs/"; exit 0; fi
NAME="$1"; HOW="$2"; shift 2
LIMIT=300
PKG="${FAULT_PKG:-api}"
putback() { git checkout --quiet -- packages docs; git clean --quiet -f -- packages/api/drizzle packages/api/src; }
fresh() { (cd packages/api && node ../../.checks-lab/fresh-platform-db.mjs); }

node .checks-lab/plant.mjs "$NAME" || exit 0
if [ "$HOW" = fresh ] && ! fresh; then
  putback
  echo "$NAME unclear: the database could not be made with it"; exit 0
fi
REPORT="$LAB_OUT/fault-$NAME.json"
node .checks-lab/pg-port-55477.mjs & PORT=$!
sleep 1
(cd "packages/$PKG" && VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test timeout --kill-after=10 "$LIMIT" node node_modules/vitest/vitest.mjs run "$@" --maxWorkers=1 --reporter=verbose --reporter=json --outputFile.json="$REPORT"); ran=$?
kill $PORT 2>/dev/null
echo "vitest exit $ran"
putback
if [ -n "$(git status --porcelain -- packages docs)" ]; then echo "the checkout could not be put back"; exit 0; fi
if [ "$ran" -eq 124 ] || [ "$ran" -eq 137 ]; then echo "$NAME killed by the time limit ($LIMIT s)"; exit 1; fi
if node .checks-lab/report.mjs "$REPORT" "$#" fail; then echo "$NAME killed"; exit 1; fi
echo "$NAME SURVIVED or unclear"
exit 0
