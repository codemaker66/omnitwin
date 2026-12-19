#!/usr/bin/env bash
# The second step, which lets the inputs take staff's own words: the shared types' suite, the event-day board's
# suite, the staff-words and event-day suites on the migrated database, seven planted faults, the new board cases on
# the pushed head, and the contract case
# on the default branch's schemas (the first step, live).
set -u
. .audit-lab/lib.sh
BEFORE=120703d46b806cc28994a292d68874dba5f26a59
CONTRACT=src/__tests__/event-day-ops.test.ts
BOARD=src/__tests__/EventDayOpsPage.test.tsx
WORDS=src/__tests__/event-day-staff-words-postgres.test.ts
lab_note "the change: every step exits 0"
lab_step types-suite - packages/types npx vitest run
lab_step board-suite - packages/web npx vitest run --reporter=verbose "$BOARD"
lab_step staff-words-on-the-database - packages/api npx vitest run --reporter=verbose "$WORDS" src/__tests__/event-day-staff-words.test.ts
lab_step event-day-routes - packages/api npx vitest run src/__tests__/event-day-ops.test.ts src/__tests__/event-authority-routes.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step event-day-on-the-database - packages/api npx vitest run src/__tests__/event-day-task-replay-postgres.test.ts src/__tests__/event-day-awaiting-acknowledgement-postgres.test.ts src/__tests__/untitled-event-reads-postgres.test.ts src/__tests__/ops-handoff-recompile-postgres.test.ts src/__tests__/ops-phase-postgres.test.ts src/__tests__/people-erasure-postgres.test.ts
lab_note "each fault must fail the case named for it (the two board faults: both cases of an API that refuses the words)"
lab_step fault-inputs-hold-staff-words-to-public-wording inputs-hold-staff-words-to-public-wording packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are taken on the way in"
lab_step fault-older-api-wording-refusal-drops-the-row older-api-wording-refusal-drops-the-row packages/web npx vitest run --reporter=verbose "$BOARD" -t "keeps a queued issue in staff's own words that"
lab_step fault-older-api-wording-refusal-not-recognised older-api-wording-refusal-not-recognised packages/web npx vitest run --reporter=verbose "$BOARD" -t "keeps a queued issue in staff's own words that"
lab_step fault-refusal-of-the-words-takes-any-issue-code refusal-of-the-words-takes-any-issue-code packages/web npx vitest run --reporter=verbose "$BOARD" -t "lets go of a queued issue the API refuses for good: a detail too long"
lab_step fault-refusal-of-the-words-takes-any-field refusal-of-the-words-takes-any-field packages/web npx vitest run --reporter=verbose "$BOARD" -t "lets go of a queued issue the API refuses for good: an escalation note"
lab_step fault-a-refused-note-taken-for-final a-refused-note-taken-for-final packages/web npx vitest run --reporter=verbose "$BOARD" -t "keeps a queued task status whose note in staff's own words the API refuses"
lab_step fault-refused-press-clears-the-form refused-press-clears-the-form packages/web npx vitest run --reporter=verbose "$BOARD" -t "says at once that the API refused an issue's words"
PUSHED=bbc8152415e2aa90ce588728c7214080faeffa4c
lab_note "the new board cases on the pushed head's page (${PUSHED:0:9}): the task note case fails (its row let go); the two let-go cases and the live press pass there, held by the faults above"
lab_old "$PUSHED" packages/web/src/pages/EventDayOpsPage.tsx
lab_step new-cases-on-the-pushed-head - packages/web npx vitest run --reporter=verbose "$BOARD" -t "lets go of a queued issue the API refuses for good|keeps a queued task status whose note in staff's own words|says at once that the API refused an issue's words"
lab_note "the contract case on the default branch's schemas (${BEFORE:0:9}, the first step): it must fail"
lab_old "$BEFORE" packages/types/src/event-day-ops.ts
lab_step contract-before - packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are taken on the way in"
