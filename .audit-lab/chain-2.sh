#!/usr/bin/env bash
# "Show the other version" as the connection drops, or while the person works on. The named cases of the question,
# the slate and today's chrome; the generated sessions of two people on one layout, who press it over a link that is
# down too, on this head and with today's rule put back (the question let go before the other version is read); the
# faults the named cases must see, five of them each run over every new case so that only its own fails; a reader's
# case under its fault; then the second half of the web suite.
set -u
. .audit-lab/lib.sh
S=src
CHOICE=$S/stores/__tests__/editor-store-conflict-choice.test.ts
SLATE_WORDS=$S/lib/__tests__/slate-save-state.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
NEW_CASES="$CHOICE $S/stores/__tests__/editor-store-kept-copies.test.ts $S/stores/__tests__/editor-store-leaving.test.ts
 $S/components/planner-chrome/__tests__/slate-leaving.test.tsx $SLATE_WORDS
 $S/__tests__/save-error-toast-timeline.test.tsx $S/stores/__tests__/editor-store-history.test.ts"
READER=$S/stores/__tests__/zz-lab-never-discard-reader.test.ts
lab_step their-version-named - packages/web npx vitest run $CHOICE $SLATE_WORDS $S/components/planner-chrome/__tests__/slate.test.tsx $S/components/planner-chrome/__tests__/slate-leaving.test.tsx $S/components/editor/cockpit/__tests__/ReferenceRoomHeader.test.tsx $S/__tests__/save-error-toast-timeline.test.tsx
lab_step identity-sessions-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1500 npx vitest run "$SESSIONS"
lab_note "today's rule put back (the question and the device's copy go first): the named case and the sessions must fail"
lab_step their-version-let-go-named their-version-let-go-before-it-is-read packages/web npx vitest run $CHOICE
lab_step identity-sessions-let-go their-version-let-go-before-it-is-read packages/web env LAB_VARIANT=let-go LAB_SESSIONS=300 timeout 1500 npx vitest run "$SESSIONS"
lab_step failed-answer-unsaid a-failed-answer-is-not-said packages/web npx vitest run $SLATE_WORDS
lab_note "the other version and its question: each fault over every new case, and only its own case fails"
lab_step change-while-reading-let-go a-change-while-their-version-reads-is-let-go packages/web npx vitest run $NEW_CASES
lab_step older-version-with-no-question an-older-version-opens-with-no-question-left packages/web npx vitest run $NEW_CASES
lab_step reload-not-working reload-shows-no-working-state packages/web npx vitest run $NEW_CASES
lab_step question-heading-replaced the-question-loses-its-heading packages/web npx vitest run $NEW_CASES
lab_step server-message-in-the-question a-server-message-taken-for-the-answer packages/web npx vitest run $NEW_CASES
lab_probe never-discard-reader.test.ts "packages/web/$READER"
lab_step reader-change-under-the-fault a-change-while-their-version-reads-is-let-go packages/web npx vitest run "$READER" -t "while that version was still being read"
lab_note "the whole web suite, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
