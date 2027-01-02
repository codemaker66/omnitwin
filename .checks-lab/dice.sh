#!/usr/bin/env bash
# dice.sh : the generated sessions with a table's pieces, as they were and as they are: the two families that stay have to play the very same sessions.
# Uses two of the copies that beside.sh left (KEEP=1), one for each form. The old form writes one word more into each line, whether the session is of the family that goes.
set -uo pipefail
OUT=${LAB_OUT:?}/dice; copies=${RUNNER_TEMP:-/tmp}/copies-web-app; folder=src/lib/layout-live/__tests__; mkdir -p "$OUT"
play() { # play <form> <file> <copy>
  local copy=$copies/$3; mkdir -p "$OUT/$1"; ( cd "$copy/packages/web" && LAB_COPY=$copy LAB_OUT=$OUT/$1 CI=1 NO_COLOR=1 timeout -k 10 1500 node node_modules/vitest/vitest.mjs run -c vitest.asked.config.ts "$folder/$2" --testTimeout=900000 --hookTimeout=300000 > "$OUT/$1.log" 2>&1 ); echo "$1: exit $?, $(grep -E '^ *Tests ' "$OUT/$1.log" | tail -1 | tr -s ' ')"
}
play before zz-before-piece-identity-sessions.test.ts 1 & play now piece-identity-sessions.test.ts 2 & wait
bad=0; for form in before now; do grep -qE '^ *Tests .*failed|no tests' "$OUT/$form.log" && { bad=1; tail -40 "$OUT/$form.log"; }; done
ls "$OUT/now/notes" > "$OUT/now.list" 2>/dev/null; ls "$OUT/before/notes" > "$OUT/before.list" 2>/dev/null
[ -s "$OUT/now.list" ] || { echo "no notes were written"; exit 1; }
cmp "$OUT/now.list" "$OUT/before.list" || bad=1
while IFS= read -r file; do
  sed 's/"wide":false,//; s/,"wide":false//' "$OUT/before/notes/$file" > "$OUT/before.$file"
  if cmp -s "$OUT/before.$file" "$OUT/now/notes/$file"; then echo "THE SAME | $file | $(wc -l < "$OUT/now/notes/$file") lines, $(wc -c < "$OUT/now/notes/$file") letters"; else bad=1; echo "DIFFERENT | $file"; diff "$OUT/before.$file" "$OUT/now/notes/$file" | head -6 | cut -c1-300; fi
done < "$OUT/now.list"
# The comparison itself: one letter changed has to be noticed.
file=$(head -1 "$OUT/now.list"); sed '1s/./#/' "$OUT/now/notes/$file" | cmp -s - "$OUT/now/notes/$file" && { echo "a changed letter is not noticed"; bad=1; } || echo "a changed letter is noticed"
exit $bad
