#!/usr/bin/env bash
# The two test files and the reproductions. The reply alarm's test as the default branch has it, alone and with React's
# scheduler taking its turn late; the changed file alone and the same way; the sort's test as the default branch has it
# and as changed, alone, and each under a limit of two seconds; planted faults, each failing the changed cases, the
# sort's on the default branch's test too; the six other heavy files each alone; the web suite's first half.
set -u
. .audit-lab/lib.sh
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
ALARM=packages/web/src/components/dashboard/enquiries/__tests__/use-reply-alarm.test.ts
LOCAL_ALARM=src/components/dashboard/enquiries/__tests__/use-reply-alarm.test.ts
SORT=packages/web/src/lib/__tests__/native-cpu-kernel-direct.test.ts
LOCAL_SORT=src/lib/__tests__/native-cpu-kernel-direct.test.ts
BIG="for 65537 seeded splats"
FIRST_CASE="not when it was just read"
mkdir -p "$LAB_OUT/notes"

lab_note "reply alarm: the default branch's file, on its own, no load: must exit 0, 8 tests"
lab_old "$BASE" "$ALARM"
lab_step reply-alarm-before-alone - packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"

lab_note "reply alarm: the default branch's case with the scheduler React uses for updates made outside act taking its turn 40 ms late, as it does when a busy machine has held it past its 5 ms slice: must FAIL, 1 test, expected the read to be called 2 times, got 1"
lab_old "$BASE" "$ALARM"
lab_step reply-alarm-before-scheduler-late - . bash .audit-lab/late-scheduler-run.sh "$LOCAL_ALARM" "$FIRST_CASE"

lab_note "reply alarm: the changed file, on its own: must exit 0, 9 tests"
lab_step reply-alarm-after-alone - packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"
lab_note "reply alarm: the changed file with the late scheduler (all of it): must exit 0, 9 tests"
lab_step reply-alarm-after-scheduler-late - . bash .audit-lab/late-scheduler-run.sh "$LOCAL_ALARM"

lab_note "reply alarm: the changed file with its visibility change sent outside act again (the case as it was): must FAIL the new case, the one with React slow to take its turn, expected the read to be called 2 times, got 1; the other 8 pass"
lab_step reply-alarm-fault-sent-outside-act visibility-change-sent-outside-act packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"
lab_note "reply alarm: the changed file without unmounting each case's hook: must FAIL, the case that closes the desk, expecting one read and finding more"
lab_step reply-alarm-fault-hooks-left-mounted earlier-hooks-left-mounted packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"
lab_note "reply alarm: three faults in the hook, each must FAIL the cases that look at the desk again after a while"
lab_step reply-alarm-fault-never-reads-again desk-never-reads-again-when-looked-at packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"
lab_step reply-alarm-fault-reads-every-time desk-reads-every-time-it-is-looked-at packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"
lab_step reply-alarm-fault-at-the-limit desk-reads-again-only-after-the-fresh-limit-is-passed packages/web npx vitest run --reporter=verbose "$LOCAL_ALARM"

lab_note "sort: the default branch's file, on its own, verbose (the large case's time is in the log): must exit 0, 18 tests"
lab_old "$BASE" "$SORT"
lab_step sort-before-alone - packages/web npx vitest run --reporter=verbose "$LOCAL_SORT"
lab_note "sort: the changed file, on its own, verbose: must exit 0, 18 tests"
lab_step sort-after-alone - packages/web npx vitest run --reporter=verbose "$LOCAL_SORT"

lab_note "sort: the large case as the default branch has it, with its limit lowered to two seconds for this step only: must FAIL, timed out in 2000 ms"
lab_old "$BASE" "$SORT"
lab_step sort-before-two-second-limit - packages/web npx vitest run --reporter=verbose --testTimeout=2000 "$LOCAL_SORT" -t "$BIG"
lab_note "sort: the changed large case with the same two-second limit: must exit 0, 1 test"
lab_step sort-after-two-second-limit - packages/web npx vitest run --reporter=verbose --testTimeout=2000 "$LOCAL_SORT" -t "$BIG"

lab_note "sort: six faults in the sort, each must FAIL the changed large case; the first two (a splat past 65,536 left out, a place written as 16 bits) only a count above 65,536 shows"
for fault in last-splat-past-sixteen-bits-left-out place-written-as-sixteen-bits tied-splats-in-reverse-order positions-nudged-by-the-sort histogram-not-cleared-between-cameras negative-near-depth-treated-as-zero; do
  lab_step "sort-after-fault-$fault" "$fault" packages/web npx vitest run --reporter=verbose "$LOCAL_SORT" -t "$BIG"
done
lab_note "sort: the same six faults against the default branch's large case, which must FAIL them too (the changed case is as sharp)"
for fault in last-splat-past-sixteen-bits-left-out place-written-as-sixteen-bits tied-splats-in-reverse-order positions-nudged-by-the-sort histogram-not-cleared-between-cameras negative-near-depth-treated-as-zero; do
  lab_old "$BASE" "$SORT"
  lab_step "sort-before-fault-$fault" "$fault" packages/web npx vitest run --reporter=verbose "$LOCAL_SORT" -t "$BIG"
done

lab_note "the six other files that ran past a limit only with four processes on four cores, each alone, every test's time and the file's total printed in the log: always exit 0, it measures"
lab_step heavy-files-each-alone - . bash .audit-lab/heavy-files.sh

lab_note "the web suite's first half, once, as CI splits it: must exit 0"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
