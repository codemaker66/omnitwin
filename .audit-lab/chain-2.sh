#!/usr/bin/env bash
# The server's side, on the job's own PostgreSQL. First, while the table holds only their own rows: the walk's
# step under plans PostgreSQL would not choose by itself, and the committed long-layout case with its rows
# numbered across ten thousand. Then that case with fresh statistics, faults in the nightly pass that one case
# of its suite sees and another does not, and the page statement written two other ways.
set -u
. .audit-lab/lib.sh
LOG_SUITE=src/__tests__/action-log-postgres.test.ts
LOG_ROUTES=src/__tests__/action-log-routes.test.ts
RETENTION=src/__tests__/dietary-retention-postgres.test.ts
LONG_LAYOUT="reads a page of a long layout"

lab_probe walk-under-other-plans.test.ts packages/api/src/__tests__/zz-lab-walk-under-other-plans.test.ts
lab_step walk-under-other-plans - packages/api npx vitest run src/__tests__/zz-lab-walk-under-other-plans.test.ts

lab_note "nothing broken: only the numbers the rows are given"
lab_step long-layout-numbered-across-ten-thousand rows-numbered-across-ten-thousand packages/api npx vitest run "$LOG_SUITE" -t "$LONG_LAYOUT"
lab_step long-layout-numbered-across-ten-thousand-cursor-by-number rows-numbered-across-ten-thousand-cursor-by-number packages/api npx vitest run "$LOG_SUITE" -t "$LONG_LAYOUT"

lab_note "the committed long-layout case with statistics gathered inside it: clean, then with the walk's step broken"
lab_step long-layout-with-fresh-statistics statistics-gathered-before-the-middle-page packages/api npx vitest run "$LOG_SUITE" -t "$LONG_LAYOUT"
lab_step long-layout-with-fresh-statistics-and-a-broken-step walk-from-the-start-with-fresh-statistics packages/api npx vitest run "$LOG_SUITE" -t "$LONG_LAYOUT"

lab_note "faults in the nightly pass: the whole suite, to see which cases notice"
for fault in redactor-takes-only-the-first-of-a-list redactor-stops-where-todays-notes-stand pass-looks-only-in-the-payload \
  redactor-keeps-the-side-before-a-change write-route-keeps-no-inverse; do
  lab_step "retention-suite-with-$fault" "$fault" packages/api npx vitest run "$RETENTION"
done

lab_note "the page statement written two other ways: the route's text check, then the long-layout case"
for fault in page-rows-read-back-by-a-join page-range-from-the-cursor; do
  lab_step "routes-with-$fault" "$fault" packages/api npx vitest run "$LOG_ROUTES"
  lab_step "long-layout-with-$fault" "$fault" packages/api npx vitest run "$LOG_SUITE" -t "$LONG_LAYOUT"
done

lab_note "nothing planted: files beside this change not yet run on this head"
lab_step piece-note-filters-and-redactors - packages/api npx vitest run src/__tests__/piece-note-retention.test.ts src/__tests__/action-log-schema.test.ts
lab_step batch-schema - packages/types npx vitest run src/__tests__/action-log-batch.test.ts
