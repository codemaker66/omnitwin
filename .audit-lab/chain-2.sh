#!/usr/bin/env bash
# The seams of the stand-in of the layout's room: a gate that holds a save at the store and again at its answer, and an optional
# gate on the live client's read. With no gate set the stand-in must be as it was: the generated sessions of two people are
# played on a hundred seeds on each of two grounds (two hundred in the main family), then a hundred seeds of the family with one
# of the two outside the live room, then a hundred of the family with the moves of the later orders added, once with the stand-in
# as it stood before its seams (carried in this lane) and once with the seams, and every outcome must be the same, in the same
# order. A planted fault that lengthens every answer by four hundred milliseconds must make the outcomes differ. Then the
# named cases and the live-room suites that use the stand-in pass with the seams. Then the gated cases with a real page: a save
# held at the store and released with each of the four fates, stored as the fate says; a save refused for a colleague's change; and
# the live client's read held, served as it was issued and as the server is by then. A planted fault that ends a vanished save as
# an answered one must make them fail.
set -u
. .audit-lab/lib.sh
FOLDER=src/lib/layout-live/__tests__
SESSIONS=$FOLDER/piece-identity-sessions.test.ts
SEARCH="--config vitest.ordering-search.config.ts"
SIZE="LAB_SESSIONS=100 LAB_OUTSIDE_SESSIONS=100 LAB_WIDE_SESSIONS=100 LAB_STORIES=0 LAB_HELD_SESSIONS=1 LAB_KEPT_SESSIONS=1"
mkdir -p "$LAB_OUT/notes"
# Runs a command and always ends 0, printing the exit it had: the step then records the counts of the run without a gate on them.
record_exit() { local rc=0; "$@" || rc=$?; echo "record-exit: the command exited $rc"; return 0; }
lab_note "the sessions with the stand-in as it stood before its seams (carried in this lane), then with the seams: each records its counts and ends 0. The sessions' own judge counts two saves it cannot explain from an older class, with the seams and without them; the gate is that every outcome is the same, in the step after these two"
lab_step sessions-without-the-seams - packages/web record_exit env LAB_VARIANT=without-seams $SIZE bash ../../.audit-lab/with-old-stand-in.sh "$SESSIONS"
lab_step sessions-with-the-seams - packages/web record_exit env LAB_VARIANT=with-seams $SIZE npx vitest run --reporter=verbose "$SESSIONS"
lab_note "every outcome of every family set beside its twin: the step below passes, and says how many it compared"
lab_step same-outcomes-without-and-with-the-seams - . node .audit-lab/same-outcomes.mjs without-seams with-seams
lab_note "the sessions with a seam that lengthens every answer by four hundred milliseconds, though no gate is set"
lab_step sessions-with-a-longer-answer a-seam-that-lengthens-every-answer packages/web env LAB_VARIANT=with-a-longer-answer $SIZE npx vitest run --reporter=verbose "$SESSIONS"
lab_note "the same set beside the outcomes without the seams: the step below MUST FAIL"
lab_step same-outcomes-with-a-longer-answer - . node .audit-lab/same-outcomes.mjs without-seams with-a-longer-answer
lab_note "the named cases and the live-room suites, which use the stand-in, with the seams: the steps below pass"
lab_step named-cases-with-the-seams - packages/web npx vitest run --reporter=verbose "$FOLDER/piece-identity.test.ts"
lab_step live-room-suites-with-the-seams - packages/web npx vitest run --reporter=verbose "$FOLDER/live-client.test.ts" "$FOLDER/live-document.test.ts" "$FOLDER/changed-over-colleague.test.ts"
lab_note "the gated cases with a real page: the step below passes"
lab_step gated-cases - packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/ordering-search/gated-server.search.ts"
lab_note "a save released as a vanish given the fate of an answered one: the step below MUST FAIL"
lab_step gated-cases-with-a-vanish-ended-as-answered a-vanished-save-ended-as-answered packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/ordering-search/gated-server.search.ts"
