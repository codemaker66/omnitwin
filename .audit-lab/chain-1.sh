#!/usr/bin/env bash
# A Diary write says what the person saw: chain 1, the two transactions on PostgreSQL. The booking mutations suite
# on this change; the new cases on the branch's head before this work; each new case of the first work on the
# default branch's core, where it must fail; and the generated sessions, many more of them, on this change and on
# the default branch's core, where the count of values replaced unseen is read.
set -u
. .audit-lab/lib.sh
BASE=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE=62105a72837b40f9cab16f6cd829676f76cee239
SUITE=src/__tests__/booking-mutations-postgres.test.ts
CORE=packages/api/src/services/booking-mutations.ts

lab_note "the change: exit 0, every case of the suite passed"
lab_step suite-on-the-change - packages/api npx vitest run --reporter=verbose "$SUITE"

lab_note "the branch's head before this work (${BEFORE:0:9}), its core: the decision date must fail, written on a confirmed booking; the other three pass there, their rule being in the shared types (chain 4) or the judgement under the lock that core already has"
lab_old "$BEFORE" "$CORE"
lab_step before-decision-date-on-a-confirmed - packages/api npx vitest run --reporter=verbose "$SUITE" -t "refuses a decision date on a booking that is no longer a hold"
lab_old "$BEFORE" "$CORE"
lab_step before-extension-on-its-standing - packages/api npx vitest run --reporter=verbose "$SUITE" -t "judges an extension on the standing"
lab_old "$BEFORE" "$CORE"
lab_step before-step-moved-to-another-event - packages/api npx vitest run --reporter=verbose "$SUITE" -t "moved to another event since"
lab_old "$BEFORE" "$CORE"
lab_step before-step-judged-under-its-locks - packages/api npx vitest run --reporter=verbose "$SUITE" -t "again under its locks"

lab_note "the default branch's core: each step below must fail, on the line named in the message"
lab_old "$BASE" "$CORE"
lab_step old-note-over-a-newer-note - packages/api npx vitest run --reporter=verbose "$SUITE" -t "saved over a colleague"
lab_old "$BASE" "$CORE"
lab_step old-two-notes-on-one-lock - packages/api npx vitest run --reporter=verbose "$SUITE" -t "waited on the same lock"
lab_old "$BASE" "$CORE"
lab_step old-third-person-between - packages/api npx vitest run --reporter=verbose "$SUITE" -t "third person"
lab_old "$BASE" "$CORE"
lab_step old-undo-over-a-later-move - packages/api npx vitest run --reporter=verbose "$SUITE" -t "someone else has moved since"
lab_old "$BASE" "$CORE"
lab_step old-release-on-changed-hours - packages/api npx vitest run --reporter=verbose "$SUITE" -t "release pressed on hours"
lab_old "$BASE" "$CORE"
lab_step old-release-while-it-waits - packages/api npx vitest run --reporter=verbose "$SUITE" -t "hours were changed while it waited"
lab_old "$BASE" "$CORE"
lab_step old-step-judged-under-its-locks - packages/api npx vitest run --reporter=verbose "$SUITE" -t "again under its locks"
lab_old "$BASE" "$CORE"
lab_step old-release-moved-to-another-room - packages/api npx vitest run --reporter=verbose "$SUITE" -t "another room while it waited"
lab_old "$BASE" "$CORE"
lab_step old-admin-release-of-a-confirmed - packages/api npx vitest run --reporter=verbose "$SUITE" -t "release of a hold someone else has confirmed"
lab_old "$BASE" "$CORE"
lab_step old-staff-release-of-a-confirmed - packages/api npx vitest run --reporter=verbose "$SUITE" -t "release of a hold confirmed elsewhere"
lab_old "$BASE" "$CORE"
lab_step old-provisional-while-it-waits - packages/api npx vitest run --reporter=verbose "$SUITE" -t "provisional again under the lock"
lab_old "$BASE" "$CORE"
lab_step old-provisional-over-a-next-action - packages/api npx vitest run --reporter=verbose "$SUITE" -t "without writing over a next action"
lab_old "$BASE" "$CORE"
lab_step old-both-roads-note - packages/api npx vitest run --reporter=verbose "$SUITE" -t "refuses a stale note alike"
lab_old "$BASE" "$CORE"
lab_step old-both-roads-step - packages/api npx vitest run --reporter=verbose "$SUITE" -t "booking moved since alike"
lab_old "$BASE" "$CORE"
lab_step old-generated-sessions - packages/api npx vitest run --reporter=verbose "$SUITE" -t "across generated sessions"

lab_note "the default branch's core: these must still pass (what stays as it was)"
lab_old "$BASE" "$CORE"
lab_step old-two-fields-both-saved - packages/api npx vitest run --reporter=verbose "$SUITE" -t "two different fields|both concurrent partial updates"
lab_old "$BASE" "$CORE"
lab_step old-page-from-before - packages/api npx vitest run --reporter=verbose "$SUITE" -t "says nothing of what it saw|nobody has moved it since|already holds what it sets"

lab_note "six hundred generated sessions with another seed: exit 0 on the change; on the default branch's core it fails, and its message counts the values replaced unseen"
MORE='s/const sessions = 150;/const sessions = 600;/; s/seeded(20261205)/seeded(20261216)/; s/}, 240_000);/}, 1_500_000);/'
lab_step sessions-600-on-the-change - packages/api bash -c "sed -i '$MORE' $SUITE && npx vitest run --reporter=verbose $SUITE -t 'across generated sessions' --testTimeout=1500000"
lab_old "$BASE" "$CORE"
lab_step sessions-600-on-the-old-core - packages/api bash -c "sed -i '$MORE' $SUITE && npx vitest run --reporter=verbose $SUITE -t 'across generated sessions' --testTimeout=1500000"
