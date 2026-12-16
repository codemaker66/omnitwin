#!/usr/bin/env bash
# The API's own cases on PostgreSQL through the real routes, the API suites beside them, and one planted fault for
# each rule they hold (every fault step must fail); then the repository's own browser cases that go from the Diary
# or the planner to a sheet, or sign a guest in (every step exits 0).
set -u
. .audit-lab/lib.sh
export VENVIEWER_PROGRESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_progress_test
export VENVIEWER_TIMING_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_timing_test
BEFORE=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
TICKS=src/__tests__/hallkeeper-progress-postgres.test.ts
PACK=src/__tests__/ops-handoff-recompile-postgres.test.ts

lab_note "the candidate: every step exits 0"
lab_step progress-database - . bash .audit-lab/progress-db.sh
lab_step sheet-reads-and-ticks - packages/api npx vitest run --reporter=verbose $TICKS
lab_step pack-against-its-event - packages/api npx vitest run --reporter=verbose $PACK
lab_step sheet-times - packages/api npx vitest run --reporter=verbose src/__tests__/hallkeeper-timing-postgres.test.ts
lab_step api-beside - packages/api npx vitest run src/__tests__/ops-handoff-routes.test.ts src/__tests__/ops-compiler.test.ts src/__tests__/events.test.ts src/__tests__/hallkeeper-sheet-v2.test.ts src/__tests__/hallkeeper-progress-gate.test.ts src/__tests__/hallkeeper-progress.test.ts src/__tests__/hallkeeper-summary.test.ts src/__tests__/claim-new-draft-postgres.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_note "the API's rule was not changed: the new API cases pass on the default branch too, and hold the rule the planner now follows"
lab_note "the sheet's API on the default branch (${BEFORE:0:9}) under the cancelled-event case: it must fail"
lab_old "$BEFORE" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts
lab_step cancelled-event-sheet-api-before - packages/api npx vitest run --reporter=verbose $TICKS -t "cancelled event the layout still links"
lab_note "one fault planted for each rule: every step must fail"
lab_step cancelled-served-fault cancelled-event-served packages/api npx vitest run --reporter=verbose $TICKS -t "cancelled event the layout still links"
lab_step owner-refused-fault sheet-owner-refused packages/api npx vitest run --reporter=verbose $TICKS -t "only from its floor or as the layout"
lab_step sales-reads-fault sales-reads-the-venues-sheets packages/api npx vitest run --reporter=verbose $TICKS -t "a sales reads a sheet"
lab_step unlinked-compile-fault compiler-takes-an-unlinked-layout packages/api npx vitest run --reporter=verbose $PACK -t "already linked to"
lab_step hallkeeper-link-fault events-route-lets-a-hallkeeper-link packages/api npx vitest run --reporter=verbose $PACK -t "already linked to"

lab_note "the repository's own browser cases from the Diary or the planner to a sheet, and signing a guest in: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/public-config-flow.spec.ts e2e/hallkeeper.spec.ts e2e/day-board.spec.ts e2e/editor-interactions.spec.ts e2e/editor.spec.ts e2e/diary-timetable.spec.ts e2e/button-action-audit.spec.ts e2e/editor-mobile-shell.spec.ts e2e/plan-room-resolve.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 20 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)
