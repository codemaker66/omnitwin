#!/usr/bin/env bash
# The API's own cases on PostgreSQL through the real routes, the API suites beside them, and one planted fault for
# each rule they hold (every fault step must fail); then the repository's own browser cases that go from the Diary
# or the planner to a sheet, or sign a guest in (every step exits 0).
set -u
. .audit-lab/lib.sh
export VENVIEWER_PROGRESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_progress_test
export VENVIEWER_TIMING_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_timing_test
BEFORE=ec1b59432d9f5eff9593c1ccc6c695fb2064daec
PUSHED=e375f931cc1ae652f075ea4cdd85d037b7ea95c1
LAST=5225328e59696df0da1fef651076622adf250d20
TICKS=src/__tests__/hallkeeper-progress-postgres.test.ts
PACK=src/__tests__/ops-handoff-recompile-postgres.test.ts

lab_note "the candidate: every step exits 0"
lab_step progress-database - . bash .audit-lab/progress-db.sh
lab_step sheet-reads-and-ticks - packages/api npx vitest run --reporter=verbose $TICKS
lab_step pack-against-its-event - packages/api npx vitest run --reporter=verbose $PACK
lab_step sheet-times - packages/api npx vitest run --reporter=verbose src/__tests__/hallkeeper-timing-postgres.test.ts
lab_step api-beside - packages/api npx vitest run src/__tests__/ops-handoff-routes.test.ts src/__tests__/ops-compiler.test.ts src/__tests__/events.test.ts src/__tests__/hallkeeper-sheet-v2.test.ts src/__tests__/hallkeeper-progress-gate.test.ts src/__tests__/hallkeeper-progress.test.ts src/__tests__/hallkeeper-summary.test.ts src/__tests__/claim-new-draft-postgres.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_note "who the sheet's API admits (the venue's floor, or the layout's owner) is not changed by this change: on the default branch (${BEFORE:0:9}) its admission cases must exit 0. The planner offers its Sheet buttons by another list, the sheet's route's roles, so these cases do not hold the planner's rule"
lab_old "$BEFORE" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts packages/api/src/lib/hallkeeper-progress.ts
lab_step sheet-admission-api-as-on-the-default-branch - packages/api npx vitest run --reporter=verbose $TICKS -t "only from its floor or as the layout"
lab_note "the sheet's API on the default branch (${BEFORE:0:9}) under the four cancelled-event cases (times when named, the cancelled event's phase, the events counted for ticks, and the answer to a sheet opened for a cancelled event beside two live ones): it must fail"
lab_old "$BEFORE" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts packages/api/src/lib/hallkeeper-progress.ts
lab_step cancelled-event-sheet-api-before - packages/api npx vitest run --reporter=verbose $TICKS -t "cancelled event"
lab_note "the sheet's API as the head pushed before the newest cases (${PUSHED:0:9}) had it: the two newest cancelled-event cases must fail"
lab_old "$PUSHED" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts packages/api/src/lib/hallkeeper-progress.ts
lab_step cancelled-events-api-pushed-head - packages/api npx vitest run --reporter=verbose $TICKS -t "never takes a cancelled event's phase|counts only events going ahead"
lab_note "this push changes nothing in the sheet's API: the two new cases hold the rule it already has (every sheet at one address is answered alike, and the scope a sheet learned, asked for by name, is answered differently), so on the head pushed before this push (${LAST:0:9}) they must exit 0"
lab_old "$LAST" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts packages/api/src/lib/hallkeeper-progress.ts
lab_step one-address-answered-alike-api-last-head - packages/api npx vitest run --reporter=verbose $TICKS -t "answers every sheet at one address alike"
lab_old "$LAST" packages/api/src/services/hallkeeper-sheet-v2-data.ts packages/api/src/routes/hallkeeper-sheet.ts packages/api/src/lib/hallkeeper-progress.ts
lab_step second-event-answered-alike-api-last-head - packages/api npx vitest run --reporter=verbose $TICKS -t "answers a sheet at no event with no event once a second event goes ahead"
lab_note "one fault planted for each rule: every step must fail"
lab_step cancelled-served-fault cancelled-event-served packages/api npx vitest run --reporter=verbose $TICKS -t "cancelled event the layout still links"
lab_step cancelled-times-fault cancelled-event-sets-the-times packages/api npx vitest run --reporter=verbose $TICKS -t "never takes a cancelled event's phase"
lab_step cancelled-counted-fault cancelled-event-counted-for-ticks packages/api npx vitest run --reporter=verbose $TICKS -t "counts only events going ahead"
lab_step owner-refused-fault sheet-owner-refused packages/api npx vitest run --reporter=verbose $TICKS -t "only from its floor or as the layout"
lab_step sales-reads-fault sales-reads-the-venues-sheets packages/api npx vitest run --reporter=verbose $TICKS -t "a sales reads a sheet"
lab_step unlinked-compile-fault compiler-takes-an-unlinked-layout packages/api npx vitest run --reporter=verbose $PACK -t "already linked to"
lab_step hallkeeper-link-fault events-route-lets-a-hallkeeper-link packages/api npx vitest run --reporter=verbose $PACK -t "already linked to"
lab_step cancelled-beside-two-live-fault cancelled-event-counted-for-ticks packages/api npx vitest run --reporter=verbose $TICKS -t "answers no event, with two linked"
lab_step one-cancelled-of-two-fault cancelled-event-counted-for-ticks packages/api npx vitest run --reporter=verbose $TICKS -t "event left when one of two is cancelled"
lab_step rebooked-event-fault rebooked-event-not-counted packages/api npx vitest run --reporter=verbose $TICKS -t "event booked again"
lab_step write-elsewhere-fault write-ignores-the-scope-the-read-shows packages/api npx vitest run --reporter=verbose $TICKS -t "event left when one of two is cancelled"
lab_step named-event-fault named-event-not-honoured packages/api npx vitest run --reporter=verbose $TICKS -t "answers every sheet at one address alike"
lab_step named-event-second-fault named-event-not-honoured packages/api npx vitest run --reporter=verbose $TICKS -t "answers a sheet at no event with no event once a second event goes ahead"

lab_note "the repository's own browser cases from the Diary or the planner to a sheet, and signing a guest in: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/public-config-flow.spec.ts e2e/hallkeeper.spec.ts e2e/day-board.spec.ts e2e/editor-interactions.spec.ts e2e/editor.spec.ts e2e/diary-timetable.spec.ts e2e/button-action-audit.spec.ts e2e/editor-mobile-shell.spec.ts e2e/plan-room-resolve.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 20 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)

lab_note "Run of show's empty status region, measured in Chromium with the region gone, empty and holding its words (boxes and spacing from the browser's own layout): on the head pushed before this push its stylesheet must show a gap (exit 1), on this head none (exit 0)"
LENS_CSS=packages/web/src/components/editor/cockpit/LensPanel.css
lab_old "$LAST" $LENS_CSS
lab_step status-region-gap-last-head - packages/web node ../../.audit-lab/probes/status-region-probe.mjs src/components/editor/cockpit/LensPanel.css last-head
if [ -f "$LAB_OUT/notes/status-region-last-head.txt" ]; then while IFS= read -r line; do lab_note "last head: $line"; done < "$LAB_OUT/notes/status-region-last-head.txt"; fi
lab_step status-region-gap - packages/web node ../../.audit-lab/probes/status-region-probe.mjs src/components/editor/cockpit/LensPanel.css head
if [ -f "$LAB_OUT/notes/status-region-head.txt" ]; then while IFS= read -r line; do lab_note "this head: $line"; done < "$LAB_OUT/notes/status-region-head.txt"; fi
