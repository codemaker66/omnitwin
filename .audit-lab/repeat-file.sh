#!/usr/bin/env bash
# One test file again and again, one run after another, with how long each run, the named case and the file took.
# From the repository root:
#   bash .audit-lab/repeat-file.sh <label> <test file as seen from the web package> <runs> <part of the case's title, or - for none>
# With AT_BASE set to a commit, each run is of the file as that commit has it (kept beside the real one under another
# name, so the real one is not touched and the rest of the suite does not pick it up).
set -u
LABEL="$1"; FILE="$2"; RUNS="$3"; TITLE="$4"
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
cd packages/web || exit 3
NOTES="$LAB_OUT/notes/$LABEL"
mkdir -p "$NOTES"
rm -f "$NOTES/wall-ms.txt"
TARGET="$FILE"
if [ -n "${AT_BASE:-}" ]; then
  TARGET="$(dirname "$FILE")/zz-lab-before-$(basename "$FILE")"
  git fetch --quiet --depth=1 origin "$BASE" || { echo "the base commit could not be fetched"; exit 3; }
  git show "FETCH_HEAD:packages/web/$FILE" > "$TARGET" || { echo "the file as at the base commit could not be read"; exit 3; }
fi
passed=0; failed=0
for i in $(seq 1 "$RUNS"); do
  started=$(date +%s%N)
  if npx vitest run --reporter=verbose --reporter=json --outputFile.json="$NOTES/run-$i.json" "$TARGET" > "$NOTES/run-$i.txt" 2>&1; then passed=$((passed+1)); else
    failed=$((failed+1)); echo "run $i failed"; grep -a -m3 "FAIL\|AssertionError\|Error:" "$NOTES/run-$i.txt"
  fi
  echo $(( ($(date +%s%N) - started) / 1000000 )) >> "$NOTES/wall-ms.txt"
done
node ../../.audit-lab/times.mjs "$LABEL" "$TITLE" "$NOTES" | tee "$NOTES/summary.txt"
echo "$LABEL: passed $passed, failed $failed, of $RUNS" | tee -a "$NOTES/summary.txt"
[ "$failed" -eq 0 ]
