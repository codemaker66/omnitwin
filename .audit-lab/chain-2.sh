#!/usr/bin/env bash
# The sort's large case under the load of the first step that saw the failures (two processes each running one third of
# the web suite, and a third running the Diary board's file, again and again), the default branch's file ten times and
# the changed file thirty times, each run one after another; then the web package's typecheck. The times (median and
# slowest, every run's) are in the log and in the notes. Exits 0 for each step whose runs all passed; the default
# branch's file under load may fail some runs, and the count says how many.
set -u
. .audit-lab/lib.sh
SORT_LOCAL=src/lib/__tests__/native-cpu-kernel-direct.test.ts
BIG="for 65537 seeded splats"
mkdir -p "$LAB_OUT/notes"

lab_note "sort, the default branch's file, ten runs one after another beside the load: the large case's time per run, its median and slowest, how many runs failed (some may, by the 20 second limit)"
lab_step sort-before-ten-under-load - . env AT_BASE=1 LIMIT_MS=20000 bash .audit-lab/with-load.sh bash .audit-lab/repeat-file.sh sort-before-load "$SORT_LOCAL" 10 "$BIG"
lab_note "result: $(cat "$LAB_OUT/notes/sort-before-load/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "sort, the changed file, thirty runs one after another beside the same load: must exit 0, 30 of 30"
lab_step sort-after-thirty-under-load - . env LIMIT_MS=20000 bash .audit-lab/with-load.sh bash .audit-lab/repeat-file.sh sort-after-load "$SORT_LOCAL" 30 "$BIG"
lab_note "result: $(cat "$LAB_OUT/notes/sort-after-load/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "the web package's typecheck: must exit 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
