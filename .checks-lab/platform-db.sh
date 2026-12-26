#!/usr/bin/env bash
# Bridge checks lab: runs API test files on the disposable platform database as the platform gate does. The gate's
# files accept only 127.0.0.1:55477, so for the length of the run that port is forwarded to the lab's own PostgreSQL.
#   (in packages/api) bash ../../.checks-lab/platform-db.sh <report name> <times> <busy processes> <file>...
# Each run writes a JSON report and report.mjs judges it. With EXPECT=fail a run is right only when every file ran,
# none was skipped and a case failed (new cases on the code before the change, or a planted fault); otherwise only when
# every case passed. Exit 0 when every run was right, 1 when one was not.
set -u
NAME="$1"; TIMES="$2"; BUSY="$3"; shift 3
MODE="${EXPECT:-pass}"
node ../../.checks-lab/pg-port-55477.mjs & PORT=$!
HOGS=""
for _ in $(seq 1 "$BUSY"); do node -e "for (;;);" & HOGS="$HOGS $!"; done
sleep 1
wrong=0
for n in $(seq 1 "$TIMES"); do
  REPORT="$LAB_OUT/$NAME-$n.json"
  VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test \
    node node_modules/vitest/vitest.mjs run "$@" --maxWorkers=1 --reporter=verbose --reporter=json --outputFile.json="$REPORT"
  echo "vitest exit $?"
  node ../../.checks-lab/report.mjs "$REPORT" "$#" "$MODE" || wrong=$((wrong + 1))
done
kill $PORT $HOGS 2>/dev/null
echo "$NAME ($MODE): $wrong of $TIMES runs not right"
if [ "$MODE" = fail ]; then [ "$wrong" -eq 0 ] && exit 1; exit 0; fi
[ "$wrong" -eq 0 ]
