#!/usr/bin/env bash
# The order of the locks beside the other writers of a layout, and the same with the logged rows taken first, the
# order the code before the change took them in. What each step should end with is in the line above it.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
# exit 1 in three cases: the two that set this code beside the code before it end in a deadlock, and a save waits while
# the logged rows are rewritten, because the pieces are held by then; every other case passes
probe_step lock-order - zz-lab-lock-order.test.ts
# exit 0: with the logged rows first, as the code before took them, there is no deadlock and that save does not wait
probe_step lock-order-with-the-log-first logged-rows-before-the-pieces zz-lab-lock-order.test.ts
# exit 0: the committed tests hold with the logged rows first
suite_step suite-with-the-log-first logged-rows-before-the-pieces dietary-retention-postgres.test.ts
suite_step erasure-with-the-log-first logged-rows-before-the-pieces people-erasure-postgres.test.ts -t "piece-note retention"
# exit 1: the committed erasure case notices a layout that is not held before its rows are read
suite_step erasure-with-the-layout-not-held layout-not-held-before-its-rows people-erasure-postgres.test.ts -t "piece-note retention"
