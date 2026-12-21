#!/usr/bin/env bash
# Each of the two test files on its own with no load, one run after another: the sort's file as the default branch has
# it ten times and as changed thirty times, the reply alarm's file as the default branch has it thirty times and as
# changed thirty times; then the web suite's second half, once, as CI splits it. The times (median and slowest, every
# run's) are in the log and in the notes. Exits 0 for each step whose runs all passed.
set -u
. .audit-lab/lib.sh
SORT_LOCAL=src/lib/__tests__/native-cpu-kernel-direct.test.ts
ALARM_LOCAL=src/components/dashboard/enquiries/__tests__/use-reply-alarm.test.ts
BIG="for 65537 seeded splats"
FIRST_CASE="not when it was just read"
mkdir -p "$LAB_OUT/notes"

lab_note "sort, the default branch's file, ten runs on its own: the large case's time per run, its median and slowest"
lab_step sort-before-ten-alone - . env AT_BASE=1 LIMIT_MS=20000 bash .audit-lab/repeat-file.sh sort-before-alone "$SORT_LOCAL" 10 "$BIG"
lab_note "result: $(cat "$LAB_OUT/notes/sort-before-alone/summary.txt" 2>/dev/null | tr '\n' ';')"
lab_note "sort, the changed file, thirty runs on its own: must exit 0, 30 of 30"
lab_step sort-after-thirty-alone - . env LIMIT_MS=20000 bash .audit-lab/repeat-file.sh sort-after-alone "$SORT_LOCAL" 30 "$BIG"
lab_note "result: $(cat "$LAB_OUT/notes/sort-after-alone/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "reply alarm, the default branch's file, thirty runs on its own"
lab_step reply-alarm-before-thirty-alone - . env AT_BASE=1 bash .audit-lab/repeat-file.sh reply-alarm-before-alone "$ALARM_LOCAL" 30 "$FIRST_CASE"
lab_note "result: $(cat "$LAB_OUT/notes/reply-alarm-before-alone/summary.txt" 2>/dev/null | tr '\n' ';')"
lab_note "reply alarm, the changed file, thirty runs on its own: must exit 0, 30 of 30"
lab_step reply-alarm-after-thirty-alone - . bash .audit-lab/repeat-file.sh reply-alarm-after-alone "$ALARM_LOCAL" 30 "$FIRST_CASE"
lab_note "result: $(cat "$LAB_OUT/notes/reply-alarm-after-alone/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "the web suite's second half, once, as CI splits it: must exit 0"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
