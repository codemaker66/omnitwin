#!/usr/bin/env bash
# plant-lane.sh <lane> : one lane of plant-pg.sh. Its PostgreSQL answers at 55477; the suites that ask for 55476 reach the same one.
set -uo pipefail
L=$1; HERE=$PWD/.checks-lab; TREE=$PLANT_W/lane$L
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:5547[67]/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
export VENVIEWER_PUBLIC_ENQUIRY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_public_enquiry_test BROKEN_PG_ROLES=$PLANT_W/roles-$L.json
echo "lane $L: $(env | grep -cE '^VENVIEWER_') addresses"
node "$HERE/broken-forward.mjs" 55476 55477 & FORWARD=$!; trap 'kill $FORWARD' EXIT; sleep 1
( cd "$TREE/packages/api" && node broken-pg.mjs prepare ) || exit 1
node "$HERE/plant-lane.mjs" "$L" "$TREE" "$(( (PLANT_END - $(date +%s)) / 60 ))"
