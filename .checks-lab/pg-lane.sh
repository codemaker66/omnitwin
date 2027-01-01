#!/usr/bin/env bash
# pg-lane.sh <lane> : one lane of pg-set.sh. Its PostgreSQL answers at 55477; the suites that ask for 55476 reach the same one. The groups of this lane run one after the other.
set -uo pipefail
L=$1; HERE=$PWD/.checks-lab; W=$BROKEN_W; S=$BROKEN_S; T0=$BROKEN_T0; MIN=$BROKEN_MIN
left() { echo $(( MIN * 60 - ($(date +%s) - T0) )); }
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:5547[67]/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
export VENVIEWER_PUBLIC_ENQUIRY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_public_enquiry_test BROKEN_PG=1 BROKEN_WORKERS=1 BROKEN_PG_ROLES=$W/roles-$L.json
echo "lane $L: $(env | grep -cE '^VENVIEWER_') addresses"
node "$HERE/broken-forward.mjs" 55476 55477 & FORWARD=$!; trap 'kill $FORWARD' EXIT; sleep 1
if [ -n "${BROKEN_SEED:-}" ]; then ( pnpm --filter @omnitwin/api run test:integration-db > "$LAB_OUT/seed-$S-$L.log" 2>&1 && echo "the integration gate passed: its database is migrated and seeded" ) || { echo "THE INTEGRATION GATE FAILED"; tail -5 "$LAB_OUT/seed-$S-$L.log"; }; fi
( cd packages/api && node broken-pg.mjs prepare ${BROKEN_SEED:+with-seed} ) || exit 1
for f in $(ls "$W"/group-*.json | sort -V); do
  g=$(basename "$f" .json); g=${g#group-}; [ $(( (g - 1) % 4 + 1 )) -eq "$L" ] || continue; grep -q '\.test\.' "$f" || continue # an empty place in the deal
  O=$W/g$g; export BROKEN_CACHE="-$g"; turn=0
  while [ "$(left)" -ge 200 ] && [ "$turn" -lt 20 ]; do
    turn=$((turn + 1)); node "$HERE/bp-round.mjs" "$O" "$(( ($(left) - 60) / 60 ))" "${CONSTANTS:-1000}" >> "$LAB_OUT/work-$S-$g.log" 2>&1; end=$(tail -1 "$LAB_OUT/work-$S-$g.log")
    echo "turn $turn, group $g: $end, $(( $(date +%s) - T0 )) s"
    for x in lost noticed weak only-too-long round dumb cost doubts again; do [ -f "$O/$x.json" ] && cp "$O/$x.json" "$LAB_OUT/$x-$S-$g.json"; done
    [ -f "$O/head/killed-h.json" ] && cp "$O/head/killed-h.json" "$LAB_OUT/who-$S-$g.json"; [ -f "$O/held-head.json" ] && cp "$O/held-head.json" "$LAB_OUT/who-loading-$S-$g.json"
    for l in "$O"/base/log-*.txt "$O"/head/log-*.txt; do [ -f "$l" ] && grep -q "Unhandled Error" "$l" && { echo "== turn $turn, $(basename "$l")"; sed 's/\x1b\[[0-9;]*m//g' "$l" | grep -A 14 "Unhandled Error" | head -40; }; done > "$LAB_OUT/errors-$S-$g.txt" 2>/dev/null || true # why a process of the runner ended by itself
    [ -f "$O/lost.json" ] && node "$HERE/bp-lost.mjs" "$O" > "$LAB_OUT/lost-$S-$g.txt" 2>&1
    case "$end" in *" done"*) break ;; esac
  done
done
exit 0
