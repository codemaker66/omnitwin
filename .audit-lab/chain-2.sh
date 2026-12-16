#!/usr/bin/env bash
# "Show the other version" as the connection drops. The named cases of the question and the slate; the generated
# sessions of two people on one layout, who now press it over a link that is down too, on this head and with today's
# rule put back (the question let go before the other version is read); a fault the slate's case must see; then the
# second half of the web suite.
set -u
. .audit-lab/lib.sh
S=src
CHOICE=$S/stores/__tests__/editor-store-conflict-choice.test.ts
SLATE_WORDS=$S/lib/__tests__/slate-save-state.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step their-version-named - packages/web npx vitest run $CHOICE $SLATE_WORDS $S/components/planner-chrome/__tests__/slate.test.tsx $S/components/editor/cockpit/__tests__/ReferenceRoomHeader.test.tsx $S/__tests__/save-error-toast-timeline.test.tsx
lab_step identity-sessions-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=300 timeout 1500 npx vitest run "$SESSIONS"
lab_note "today's rule put back (the question and the device's copy go first): the named case and the sessions must fail"
lab_step their-version-let-go-named their-version-let-go-before-it-is-read packages/web npx vitest run $CHOICE
lab_step identity-sessions-let-go their-version-let-go-before-it-is-read packages/web env LAB_VARIANT=let-go LAB_SESSIONS=300 timeout 1500 npx vitest run "$SESSIONS"
lab_step failed-answer-unsaid a-failed-answer-is-not-said packages/web npx vitest run $SLATE_WORDS
lab_note "the whole web suite, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
