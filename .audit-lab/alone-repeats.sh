#!/usr/bin/env bash
# The Diary board's test file thirty times on its own, one run after another. From the repository root.
set -u
cd packages/web || exit 3
FILE=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
NOTES="$LAB_OUT/notes"
mkdir -p "$NOTES"
passed=0; failed=0
for i in $(seq 1 30); do
  if npx vitest run "$FILE" > "$NOTES/alone-run-$i.txt" 2>&1; then passed=$((passed+1)); else
    failed=$((failed+1)); echo "run $i failed"; grep -a -m3 "FAIL\|AssertionError\|TestingLibraryElementError" "$NOTES/alone-run-$i.txt"
  fi
done
echo "passed $passed, failed $failed, of 30, on its own" | tee "$NOTES/alone-counts.txt"
[ "$failed" -eq 0 ]
