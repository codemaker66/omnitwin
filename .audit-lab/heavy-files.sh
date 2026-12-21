#!/usr/bin/env bash
# The six other files that ran past a limit only when four processes shared four cores, each run alone, one after
# another, with every test's time and the file's total printed. From the repository root. Always exits 0: it measures.
set -u
cd packages/web || exit 3
NOTES="$LAB_OUT/notes/heavy-files"
mkdir -p "$NOTES"
n=0
for FILE in \
  src/components/auth/__tests__/GuardedPagePreload.test.tsx \
  src/components/grand-hall/__tests__/hall-beyond.test.ts \
  src/components/grand-hall/__tests__/hall-doors.test.ts \
  src/components/editor/cockpit/__tests__/CostsLensPanel.test.tsx \
  src/components/grand-hall/__tests__/hall-geometry.test.ts \
  src/__tests__/activity-convention.test.ts
do
  n=$((n+1))
  name=$(basename "$FILE")
  echo "==== $FILE"
  started=$(date +%s%N)
  npx vitest run --reporter=verbose --reporter=json --outputFile.json="$NOTES/$n.json" "$FILE" > "$NOTES/$n.txt" 2>&1
  status=$?
  echo "$name: exit $status, whole vitest run $(( ($(date +%s%N) - started) / 1000000 )) ms"
  grep -a "Duration\|Tests  " "$NOTES/$n.txt" | sed 's/\x1b\[[0-9;]*m//g'
  node ../../.audit-lab/case-durations.mjs "$name" "$NOTES/$n.json"
done
exit 0
