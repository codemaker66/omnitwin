#!/usr/bin/env bash
# The API of the first step on the migrated database: the staff-words suite, the helper that holds phrases
# together, the suites beside them, eight planted faults, and the suite on the default branch's route and service
# (twelve of its fourteen cases must fail there).
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
WORDS=src/__tests__/event-day-staff-words-postgres.test.ts
HELD=src/__tests__/event-day-staff-words.test.ts
lab_note "the change: every step exits 0"
lab_step staff-words-on-the-database - packages/api npx vitest run --reporter=verbose "$WORDS"
lab_step phrases-held-together - packages/api npx vitest run --reporter=verbose "$HELD"
lab_step staff-words-on-the-database-again - packages/api npx vitest run "$WORDS"
lab_step event-day-routes - packages/api npx vitest run src/__tests__/event-day-ops.test.ts src/__tests__/event-authority-routes.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step event-day-on-the-database - packages/api npx vitest run src/__tests__/event-day-task-replay-postgres.test.ts src/__tests__/event-day-awaiting-acknowledgement-postgres.test.ts src/__tests__/untitled-event-reads-postgres.test.ts src/__tests__/ops-handoff-recompile-postgres.test.ts src/__tests__/ops-phase-postgres.test.ts
lab_step erasure-on-the-database - packages/api npx vitest run src/__tests__/people-erasure-postgres.test.ts
lab_note "each fault must fail the case named for it"
caught() { lab_step "fault-$1" "$1" packages/api npx vitest run --reporter=verbose "$WORDS" -t "$2"; }
caught staff-words-reworded-in-escalation-notes "serves an issue stored in staff's own words as written"
caught older-pages-served-staff-words-as-written "gives a page that does not ask the same words held together"
caught status-lines-stored-as-written "goes through logging, a change and closing"
caught phrase-inside-a-held-phrase-left-whole "goes through logging, a change and closing"
caught report-sent-again-logged-under-a-new-id "logs a report sent again under its own id once"
caught another-events-issue-answered-for-its-id "refuses an id another venue's event holds"
caught waiting-report-meets-the-key-unprepared "answers a report that arrives while its first send is still being written"
caught answers-vary-by-nothing "says its answers depend on the staff-words header"
lab_step fault-phrase-inside-held-on-the-helper phrase-inside-a-held-phrase-left-whole packages/api npx vitest run --reporter=verbose "$HELD" -t "one beginning inside the other"
lab_note "the suite on the default branch's route and service: twelve cases fail; the completion note read again and the inputs still refused pass"
lab_old "$BEFORE" packages/api/src/routes/event-day-ops.ts packages/api/src/services/event-day-ops.ts
lab_step staff-words-before - packages/api npx vitest run --reporter=verbose "$WORDS"
