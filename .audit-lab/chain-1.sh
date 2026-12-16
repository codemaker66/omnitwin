#!/usr/bin/env bash
# The web side of the first step: the event-day board's suite, the sheet's tick queue, the suites beside them, and
# twelve planted faults, each run against the case that holds its rule.
set -u
. .audit-lab/lib.sh
BOARD=src/__tests__/EventDayOpsPage.test.tsx
TICKS="src/lib/__tests__/progress-sync-queue.test.ts src/pages/__tests__/HallkeeperPage.offline-queue.test.tsx"
lab_note "the change: every step exits 0"
lab_step board-suite - packages/web npx vitest run --reporter=verbose "$BOARD"
lab_step sheet-tick-queue - packages/web npx vitest run --reporter=verbose $TICKS
lab_step board-neighbours - packages/web npx vitest run src/components/hallkeeper/__tests__/useHallkeeperContext.test.tsx src/components/hallkeeper/__tests__/KeepInView.test.tsx src/lib/__tests__/event-day-offline-queue.test.ts src/pages/hallkeeper/__tests__/DayBoardPage.test.tsx src/pages/__tests__/HallkeeperPage.test.tsx src/pages/__tests__/HallkeeperPage.release.test.tsx
lab_step client-suites - packages/web npx vitest run src/__tests__/api-client.test.ts src/api/__tests__/response-validation.test.ts src/api/__tests__/plan-claim-secret-header.test.ts
lab_note "each fault must fail the case named for it"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run --reporter=verbose "$BOARD" -t "$2"; }
caught board-read-without-asking-for-staff-words "reads an issue in staff's own words as written"
caught forbidden-drops-a-queued-row "the server refuses for the next person signed in"
caught own-refusal-keeps-the-row "the very person who made them"
lab_step fault-own-refusal-keeps-the-row-in-the-orders own-refusal-keeps-the-row packages/web npx vitest run "$BOARD" -t "Start refused"
caught issue-not-resent-without-its-id "logs an issue pressed live without its id"
caught queued-report-takes-a-new-id "sends a report whose answer never came again"
caught issue-change-shows-the-answers-wording "keeps showing an issue in staff's own words as read"
caught every-press-of-the-same-words-one-id "gives each press of Log issue an id of its own"
caught double-tap-sent-under-a-new-id "while the first is still on its way"
caught double-tap-listed-twice "while the first is still on its way"
caught same-words-on-another-event-one-id "the same words pressed on another event"
lab_step fault-tick-refused-for-this-person-deleted tick-refused-for-this-person-deleted packages/web npx vitest run --reporter=verbose $TICKS -t "person signed in now"
lab_step fault-every-tick-asked-after-a-refusal every-tick-asked-after-a-refusal packages/web npx vitest run --reporter=verbose $TICKS -t "asks once for a sheet"
