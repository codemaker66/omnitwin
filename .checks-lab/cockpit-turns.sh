#!/usr/bin/env bash
# One test file on this change's source files and on master's, in turns, beside three busy processes: it measures, it does not judge.
#   bash cockpit-turns.sh <public commit> <file with the changed source paths> <pairs>
set -u
BASE="$1"; LIST=".checks-lab/$2"; PAIRS="$3"; FILE=src/components/editor/cockpit/__tests__/CockpitBottom.test.tsx
git fetch --quiet --depth=1 origin "$BASE" || { echo "no base"; exit 1; }
KEEP=$(mktemp -d)
while read -r f; do mkdir -p "$KEEP/as-changed/$(dirname "$f")" "$KEEP/master/$(dirname "$f")"; cp "$f" "$KEEP/as-changed/$f"; git show "$BASE:$f" > "$KEEP/master/$f" || exit 1; done < "$LIST"
take() { while read -r f; do cp "$KEEP/$1/$f" "$f"; done < "$LIST"; }
HOGS=(); for _ in 1 2 3; do node -e 'for (;;);' & HOGS+=($!); done
declare -A BAD=([master]=0 [as-changed]=0)
for n in $(seq 1 "$PAIRS"); do
  for side in master as-changed; do
    take "$side"
    ( cd packages/web && TZ=UTC node node_modules/vitest/vitest.mjs run "$FILE" > "$KEEP/$side-$n.txt" 2>&1 ) || { BAD[$side]=$((BAD[$side]+1)); echo "pair $n, $side:"; grep -aE "FAIL |AssertionError|Tests " "$KEEP/$side-$n.txt" | head -n 6; }
  done
done
take as-changed; kill "${HOGS[@]}"
echo "TURNS of $PAIRS: master's sources ${BAD[master]} failed, as changed ${BAD[as-changed]} failed"
[ -z "$(git status --porcelain -- packages)" ] || { git status --short -- packages; exit 1; }
