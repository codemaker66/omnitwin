#!/usr/bin/env bash
# beside-pg-lane.sh <lane> : one lane of beside-pg.sh. Its PostgreSQL answers at 55477; the suites that ask for 55476 reach the same one.
# Every database that CI's list names is made, and one clean copy with all the tables beside them: each run gets its databases anew from it.
set -uo pipefail
n=$1; HERE=$PWD/.checks-lab; OUT=${LAB_OUT:?}/$NAME; copy=${RUNNER_TEMP:-/tmp}/copies-pg/$n
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:5547[67]/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
export BROKEN_PG_ROLES=${RUNNER_TEMP:-/tmp}/roles-$n.json LAB_FRESH=1
echo "lane $n: $(env | grep -cE '^VENVIEWER_') addresses"
bash "$HERE/copy.sh" "$copy" api || exit 1
cp "$HERE/broken-pg.mjs" "$copy/packages/api/broken-pg.mjs"
node "$HERE/broken-forward.mjs" 55476 55477 & FORWARD=$!; trap 'kill $FORWARD' EXIT; sleep 1
( cd "$copy/packages/api" && node broken-pg.mjs prepare ) || exit 1
LAB_COPY=$copy node "$HERE/beside.mjs" api "$ROWS" "$OUT" "$n" 4 > "$OUT/lane-$n.log" 2>&1; code=$?
exit $code
