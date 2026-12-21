#!/usr/bin/env bash
# The Diary board's drawer-save case. The default branch's case, on its own, then failing when the board starts a read
# late and failing when the board shows the booking a tick after its notice; the changed case passing both; three
# faults each failing it; then the web suite's second half once, as CI splits it. Exits 0 when the changed case and
# the second half pass.
set -u
. .audit-lab/lib.sh
BASE=22b7a66d66c85e9aab52530b6f53b4008426a0de
FILE=packages/web/src/pages/diary/__tests__/DiaryBoardPage.test.tsx
LOCAL=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
CASE="holds a booking saved from the drawer"

lab_note "the default branch's case, as it stands: must exit 0, one test"
lab_old "$BASE" "$FILE"
lab_step default-case-on-its-own - packages/web npx vitest run --reporter=verbose "$LOCAL" -t "$CASE"

lab_note "the default branch's case with the second case added to it, which learns of the board's second read only after the case's loop has run: must FAIL, the new case, at its last wait"
lab_old "$BASE" "$FILE"
lab_step default-case-board-starts-a-read-late - . bash .audit-lab/late-read-run.sh

lab_note "the default branch's case on a board that shows what the page hands it 40 ms late: must FAIL at the check that the booking as saved is there"
lab_old "$BASE" "$FILE"
lab_step default-case-board-a-tick-behind - . bash .audit-lab/slow-board-run.sh "$CASE"

lab_note "the changed case, both of its runs (the board starting its reads at once and 50 ms late): must exit 0, two tests"
lab_step changed-case-both-runs - packages/web npx vitest run --reporter=verbose "$LOCAL" -t "$CASE"
lab_note "the changed case on the board that shows what the page hands it 40 ms late: must exit 0, two tests"
lab_step changed-case-board-a-tick-behind - . bash .audit-lab/slow-board-run.sh "$CASE"
lab_note "the changed case's whole file once: must exit 0"
lab_step changed-case-whole-file - packages/web npx vitest run "$LOCAL"

lab_note "each fault must fail the changed case"
lab_step fault-booking-dropped-before-its-read board-drops-the-saved-booking-before-its-read-is-in packages/web npx vitest run --reporter=verbose "$LOCAL" -t "$CASE"
lab_step fault-reopened-says-old-title reopened-booking-says-the-title-before-the-save packages/web npx vitest run --reporter=verbose "$LOCAL" -t "$CASE"
lab_step fault-booking-never-let-go saved-booking-never-let-go-once-its-read-is-in packages/web npx vitest run --reporter=verbose "$LOCAL" -t "$CASE"

lab_note "the web suite's second half, once, as CI splits it (the half the case failed in): must exit 0"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
