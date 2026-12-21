#!/usr/bin/env bash
# The web suite under load, again and again, keeping every round's log. Three processes each run one third of the
# suite (the Diary board's file left out, as in the step that first saw the failure) in a loop, beside a fourth that
# runs the Diary board's file in a loop, until the time is up. A round that ends with a failure keeps its whole log.
# Exits 1 if any round of any third failed, 0 if none did. From the repository root.
set -u
cd packages/web || exit 3
FILE=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
NOTES="$LAB_OUT/notes"
mkdir -p "$NOTES/rounds"
MINUTES="${HUNT_MINUTES:-24}"
END=$(( $(date +%s) + MINUTES * 60 ))
third() {
  local t="$1" r=0 f=0
  while [ "$(date +%s)" -lt "$END" ]; do
    r=$((r+1))
    if npx vitest run --shard="$t/3" --exclude "$FILE" > "$NOTES/rounds/third-$t-round-$r.txt" 2>&1; then
      rm -f "$NOTES/rounds/third-$t-round-$r.txt"
    else
      f=$((f+1))
      grep -a "FAIL \| ✗ \| × \|AssertionError\|Error:" "$NOTES/rounds/third-$t-round-$r.txt" | head -20 > "$NOTES/rounds/third-$t-round-$r-what.txt"
    fi
    echo "third $t: rounds finished $r, failed $f" > "$NOTES/third-$t-count.txt"
  done
}
diary() {
  local r=0 f=0
  while [ "$(date +%s)" -lt "$END" ]; do
    r=$((r+1))
    if npx vitest run "$FILE" > "$NOTES/rounds/diary-round-$r.txt" 2>&1; then rm -f "$NOTES/rounds/diary-round-$r.txt"; else f=$((f+1)); fi
    echo "diary file: rounds finished $r, failed $f" > "$NOTES/diary-count.txt"
  done
}
third 1 & A=$!
third 2 & B=$!
third 3 & C=$!
diary & D=$!
wait "$A" "$B" "$C" "$D"
cat "$NOTES"/third-*-count.txt "$NOTES/diary-count.txt" | tee "$NOTES/counts.txt"
for w in "$NOTES"/rounds/*-what.txt; do [ -e "$w" ] && { echo "== $(basename "$w")"; cat "$w"; }; done | tee "$NOTES/failures.txt"
! ls "$NOTES"/rounds/third-*-round-*-what.txt > /dev/null 2>&1
