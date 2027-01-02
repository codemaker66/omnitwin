#!/usr/bin/env bash
# The mistakes of rows.json in four copies of the server side by side.   bash asked.sh <now|before>
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done # no setting of the machine reaches a test
STATE=$1; HERE=$PWD/.checks-lab; STARTED=$(date +%s); OUT=${LAB_OUT:?}/$STATE; COPIES=${RUNNER_TEMP:-/tmp}/copies-$STATE; mkdir -p "$OUT" "$COPIES"
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log"; exit 1; }
lanes=4
for n in $(seq 1 "$lanes"); do
  copy=$COPIES/$n; mkdir -p "$copy/packages"
  for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
  for path in packages/*/; do pack=$(basename "$path")
    case $pack in
      api|types)
        mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist -cf - . | tar -C "$copy/packages/$pack" -xf -
        for one in node_modules dist; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
      *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
    esac
  done
  cp "$HERE/vitest.asked.ts" "$copy/packages/api/vitest.asked.config.ts"
done
echo "$STATE: $lanes copies after $(( $(date +%s) - STARTED )) s; $(git status --porcelain -- packages | wc -l) files under packages are not this commit's own"
code=0
# The machine's memory is watched: a mistake that makes a loop run for ever took two whole machines away in the first round.
( BROKEN_FREE_MB=3500 BROKEN_EVERY_MS=250 node "$HERE/bp-mem.mjs" "$OUT/memory-$STATE.txt" < /dev/null > /dev/null 2>&1 & echo $! > "$COPIES/memory.pid" ) # not a job of this shell: "wait" does not wait for it
for n in $(seq 1 "$lanes"); do
  LAB_COPY=$COPIES/$n node "$HERE/levels.mjs" "$STATE" "$OUT" "$n" "$lanes" > "$OUT/lane-$n.log" 2>&1 &
done
for job in $(jobs -p); do wait "$job" || code=1; done
for n in $(seq 1 "$lanes"); do echo "== lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-330; done
kill "$(cat "$COPIES/memory.pid")" 2>/dev/null; sleep 1; echo "== memory"; cut -c1-300 "$OUT/memory-$STATE.txt" 2>/dev/null | tail -n 40
rm -rf "$COPIES"
echo "$STATE ended with $code after $(( $(date +%s) - STARTED )) s"; exit $code
