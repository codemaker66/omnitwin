#!/usr/bin/env bash
# One Diary board test file run thirty times on its own, then the web suite's second half once, as CI splits it. Exits 0 when all pass.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/notes"
F=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
lab_note "the Diary board's test file, thirty runs one after another; each run's output in notes/diary-run-N.txt"
lab_step diary-board-thirty-times - packages/web bash -c 'p=0; f=0; for i in $(seq 1 30); do if npx vitest run "$0" > "$LAB_OUT/notes/diary-run-$i.txt" 2>&1; then p=$((p+1)); else f=$((f+1)); echo "run $i failed"; grep -m3 "FAIL\|AssertionError" "$LAB_OUT/notes/diary-run-$i.txt"; fi; done; echo "passed $p, failed $f, of 30" | tee "$LAB_OUT/notes/diary-counts.txt"; [ "$f" -eq 0 ]' "$F"
lab_note "counts: $(cat "$LAB_OUT/notes/diary-counts.txt" 2>/dev/null)"
lab_note "the web suite's second half, once, as CI splits it (the half the test failed in)"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
