#!/usr/bin/env bash
# The Diary board's test file thirty times, each run beside two other vitest processes that run the rest of the web
# suite one third at a time, again and again, until the thirty are done. From the repository root.
set -u
cd packages/web || exit 3
FILE=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
NOTES="$LAB_OUT/notes"
mkdir -p "$NOTES"
rm -f "$NOTES/stop-busy" "$NOTES"/busy-rounds-*.txt
busy() {
  local third="$1" rounds=0 failed=0
  while [ ! -e "$NOTES/stop-busy" ]; do
    if npx vitest run --shard="$third/3" --exclude "$FILE" > "$NOTES/busy-$third-last.txt" 2>&1; then :; else failed=$((failed+1)); fi
    rounds=$((rounds+1))
    echo "rounds finished $rounds, ended with failures $failed" > "$NOTES/busy-rounds-$third.txt"
  done
}
busy 1 &
BUSY_ONE=$!
busy 2 &
BUSY_TWO=$!
# let both get going before the first run
sleep 60
passed=0; failed=0
for i in $(seq 1 30); do
  started=$(date +%s)
  if npx vitest run "$FILE" > "$NOTES/busy-run-$i.txt" 2>&1; then passed=$((passed+1)); else
    failed=$((failed+1)); echo "run $i failed"; grep -a -m3 "FAIL\|AssertionError\|TestingLibraryElementError" "$NOTES/busy-run-$i.txt"
  fi
  echo "run $i took $(( $(date +%s) - started )) s, beside: $(cat "$NOTES"/busy-rounds-*.txt 2>/dev/null | tr '\n' ';')" | tee -a "$NOTES/busy-timings.txt"
done
touch "$NOTES/stop-busy"
echo "passed $passed, failed $failed, of 30, beside two other vitest processes" | tee "$NOTES/busy-counts.txt"
wait "$BUSY_ONE" "$BUSY_TWO"
cat "$NOTES"/busy-rounds-*.txt | tee -a "$NOTES/busy-counts.txt"
[ "$failed" -eq 0 ]
