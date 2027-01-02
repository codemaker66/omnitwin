#!/usr/bin/env bash
# The mistakes of a list, each put into two whole states of the web app: the code and its tests as they are now, and both as they were before.   bash states.sh <rows file> <name>
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done # no setting of the machine reaches a test
ROWS=$1; NAME=$2; HERE=$PWD/.checks-lab; STARTED=$(date +%s); OUT=${LAB_OUT:?}/$NAME; COPIES=${RUNNER_TEMP:-/tmp}/copies-$NAME; mkdir -p "$OUT" "$COPIES"
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log"; exit 1; }
git fetch --quiet --depth=1 origin "$(grep -m1 -oE '"commit": "[0-9a-f]{40}"' "$HERE/then.json" | grep -oE '[0-9a-f]{40}')" || exit 1
lanes=4
for n in $(seq 1 "$lanes"); do for state in now then; do bash "$HERE/copy-tour.sh" "$COPIES/$n/$state" "$state" > "$OUT/copy-$n-$state.log" 2>&1 || { cat "$OUT/copy-$n-$state.log"; exit 1; }; done; done
tail -1 "$OUT/copy-1-then.log"; echo "$NAME: $lanes times two copies after $(( $(date +%s) - STARTED )) s; $(git status --porcelain -- packages | wc -l) files under packages are not this commit's own"
code=0
( BROKEN_FREE_MB=3500 BROKEN_EVERY_MS=250 node "$HERE/bp-mem.mjs" "$OUT/memory.txt" < /dev/null > /dev/null 2>&1 & echo $! > "$COPIES/memory.pid" ) # the machine's memory is watched; not a job of this shell: "wait" does not wait for it
for n in $(seq 1 "$lanes"); do LAB_COPIES=$COPIES/$n node "$HERE/states.mjs" "$ROWS" "$OUT" "$n" "$lanes" > "$OUT/lane-$n.log" 2>&1 & done
for job in $(jobs -p); do wait "$job" || code=1; done
for n in $(seq 1 "$lanes"); do echo "== lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-420; done
kill "$(cat "$COPIES/memory.pid")" 2>/dev/null; sleep 1; echo "== memory"; cut -c1-300 "$OUT/memory.txt" 2>/dev/null | tail -n 12
rm -rf "$COPIES"
echo "$NAME ended with $code after $(( $(date +%s) - STARTED )) s"; exit $code
