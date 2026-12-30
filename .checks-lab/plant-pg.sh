#!/usr/bin/env bash
# plant-pg.sh <minutes> : the breaks of rows.json, shared out over four lanes. Each lane has a checkout of its own beside this one (a break changes a file) and a PostgreSQL of its own, made for the run.
set -uo pipefail
MIN=$1; T0=$(date +%s); HERE=$PWD/.checks-lab; W=$(dirname "$PWD")/planted; mkdir -p "$W" "$LAB_OUT"
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
for l in 1 2 3 4; do git worktree add --quiet --detach "$W/lane$l" HEAD || exit 1; done
for l in 1 2 3 4; do ( cd "$W/lane$l" && pnpm install --frozen-lockfile --prefer-offline > "$LAB_OUT/install-$l.log" 2>&1 && pnpm --filter @omnitwin/types build > "$LAB_OUT/types-$l.log" 2>&1 && cp "$HERE/broken-pg.mjs" packages/api/ || echo "LANE $l IS NOT READY" ) & done; wait
echo "four checkouts ready after $(( $(date +%s) - T0 )) s"
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:55477/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
export PLANT_W=$W PLANT_END=$(( T0 + MIN * 60 - 120 ))
node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image "$image" --databases-from VENVIEWER_ --port 55477 --minutes "$MIN" --logs "$LAB_OUT/lanes" -- bash .checks-lab/plant-lane.sh '{lane}'; code=$?
rm -f "$LAB_OUT"/lanes/environment-*.json
grep -h -E "^lane [0-9] done|NOT AS AWAITED|NOT GREEN|NOT REACHED|NOT PLANTED|NO ANSWER" "$LAB_OUT"/planted-*.txt; echo "ended after $(( $(date +%s) - T0 )) s"
[ "$(cat "$LAB_OUT"/planted-*.txt | grep -c -E '^lane [0-9] done')" -eq 4 ] && [ "$code" -eq 0 ] && ! grep -q -E "NOT AS AWAITED|NOT GREEN|NOT REACHED|NOT PLANTED|NO ANSWER" "$LAB_OUT"/planted-*.txt
