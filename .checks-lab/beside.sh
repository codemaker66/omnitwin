#!/usr/bin/env bash
# The mistakes of a list in four copies of one package side by side.   bash beside.sh <web|api> <rows file> <name>      (KEEP=1: the copies stay for the next step)
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done # no setting of the machine reaches a test
PKG=$1; ROWS=$2; NAME=$3; HERE=$PWD/.checks-lab; STARTED=$(date +%s); OUT=${LAB_OUT:?}/$NAME; COPIES=${RUNNER_TEMP:-/tmp}/copies-$NAME; mkdir -p "$OUT" "$COPIES"
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log"; exit 1; }
git fetch --quiet --depth=1 origin "$(grep -m1 -oE '"commit": "[0-9a-f]{40}"' "$HERE/old.json" | grep -oE '[0-9a-f]{40}')" || exit 1
lanes=4
for n in $(seq 1 "$lanes"); do bash "$HERE/copy.sh" "$COPIES/$n" "$PKG" > "$OUT/copy-$n.log" 2>&1 || { cat "$OUT/copy-$n.log"; exit 1; }; done
tail -1 "$OUT/copy-1.log"; echo "$NAME: $lanes copies after $(( $(date +%s) - STARTED )) s; $(git status --porcelain -- packages | wc -l) files under packages are not this commit's own"
code=0
( BROKEN_FREE_MB=3500 BROKEN_EVERY_MS=250 node "$HERE/bp-mem.mjs" "$OUT/memory.txt" < /dev/null > /dev/null 2>&1 & echo $! > "$COPIES/memory.pid" ) # the machine's memory is watched; not a job of this shell: "wait" does not wait for it
for n in $(seq 1 "$lanes"); do LAB_COPY=$COPIES/$n node "$HERE/beside.mjs" "$PKG" "$ROWS" "$OUT" "$n" "$lanes" > "$OUT/lane-$n.log" 2>&1 & done
for job in $(jobs -p); do wait "$job" || code=1; done
for n in $(seq 1 "$lanes"); do echo "== lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-420; done
kill "$(cat "$COPIES/memory.pid")" 2>/dev/null; sleep 1; echo "== memory"; cut -c1-300 "$OUT/memory.txt" 2>/dev/null | tail -n 20
[ -n "${KEEP:-}" ] || rm -rf "$COPIES"
echo "$NAME ended with $code after $(( $(date +%s) - STARTED )) s"; exit $code
