#!/usr/bin/env bash
# Which drawing before the first case leaves that case nothing to build? Each way draws once on an emptied store; the store is put
# aside, and each of three first cases opens on a copy of it. A: as the last check had it (one phone, a desk that is closed at once).
# B: a small phone, a phone, a desk that is clicked. C: as B without the small phone. D: as A, three seconds before the browser closes.
# "kept" is the same case on the store it has filled itself: the least it can take on this machine.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); bad=0; CACHE=$HOME/.cache
since() { echo $(( $(date +%s) - STARTED )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
empty() { rm -rf "$CACHE"/mesa_shader_cache*; }
built() { echo "$(find "$CACHE"/mesa_shader_cache* -type f 2>/dev/null | wc -l) files, $(du -sk "$CACHE"/mesa_shader_cache* 2>/dev/null | awk '{t+=$1} END {print t+0}') KB"; }
keep() { rm -rf "$ROOT/lab-store/$1"; mkdir -p "$ROOT/lab-store/$1"; cp -a "$CACHE"/mesa_shader_cache* "$ROOT/lab-store/$1/"; }
put() { empty; cp -a "$ROOT/lab-store/$1"/. "$CACHE/"; }
play() { (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=$1 WAITS_FROM_MS=100 WAITS_FILE="$OUT/waits-$2.json" xvfb-run --auto-servernum pnpm exec playwright test "${@:3}" --retries 0 --update-snapshots=none --reporter "list,$LAB/waits.mjs") > "$OUT/cases-$2.log" 2>&1; }
warm() { # <way>: the drawing alone, on an emptied store
  cp "$LAB/warm-$1.ts" "$WEB/e2e/support/warm-the-graphics.ts"; empty
  (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/editor-interactions.spec.ts -g "no case of this name" --pass-with-no-tests) > "$OUT/warm-$1.log" 2>&1
  echo "LAB way $1: $(plain "$OUT/warm-$1.log" | grep -aE "planner's hall" | cut -c1-240) | store $(built)"; keep "$1"
}
first() { # <name> <arguments>: one case, its time, the presses, what it added to the store
  local before; before=$(built); play 0 "$@" || bad=1; echo "LAB   $1: $(node "$LAB/first-times.mjs" "$OUT/waits-$1.json" 2>&1 | head -3) | store $before -> $(built)"; }
PHONE=(e2e/editor-mobile-shell.spec.ts -g "phone 320 uses"); TALL=(e2e/editor-mobile-shell.spec.ts -g "phone 430 uses"); DESK=(e2e/editor-interactions.spec.ts -g "F key opens the furniture panel")
(cd "$WEB" && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) > "$OUT/build.log" 2>&1 || { tail -30 "$OUT/build.log" | sed 's/^/LAB /'; exit 1; }
echo "LAB built after $(since) s; $(lscpu | sed -n 's/^Model name: *//p'); $(ls -d "$CACHE"/mesa* 2>/dev/null | tr '\n' ' ')"
empty; first phone-nothing "${PHONE[@]}"; first phone-kept "${PHONE[@]}"; empty; first desk-nothing "${DESK[@]}"; first desk-kept "${DESK[@]}"
for way in A B C D; do
  warm $way
  put $way; first "phone-$way" "${PHONE[@]}"
  put $way; first "desk-$way" "${DESK[@]}"
  [ $way = D ] || { put $way; first "tall-$way" "${TALL[@]}"; }
done
rm -rf "$ROOT/lab-store"; echo "LAB done after $(since) s"; exit $bad
