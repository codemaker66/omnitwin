#!/usr/bin/env bash
# The mistakes of a list, asked of suites that need a database: four lanes, each with a PostgreSQL of its own and a copy of the server of its own.   bash beside-pg.sh <rows file> <name>
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export ROWS=$1 NAME=$2; OUT=${LAB_OUT:?}/$NAME; mkdir -p "$OUT"; image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log"; exit 1; }
git fetch --quiet --depth=1 origin "$(grep -m1 -oE '"commit": "[0-9a-f]{40}"' .checks-lab/old.json | grep -oE '[0-9a-f]{40}')" || exit 1
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:55477/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image "$image" --databases-from VENVIEWER_ --port 55477 --minutes $(( ${LAB_MINUTES:-30} + 6 )) --logs "$OUT/lanes" -- bash .checks-lab/beside-pg-lane.sh '{lane}'; code=$?
rm -f "$OUT/lanes"/environment-*.json
for n in 1 2 3 4; do echo "== lane $n"; cat "$OUT/lanes/lane-$n.log" 2>/dev/null | cut -c1-300; grep -v '^$' "$OUT/lane-$n.log" 2>/dev/null | cut -c1-420; done
echo "ended with $code"; exit $code
