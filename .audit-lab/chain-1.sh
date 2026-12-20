#!/usr/bin/env bash
# This head as code: the web package's lint and typecheck; the planner's named cases whole (the twelve that name how a
# table put back is lost fail, every other passes); the rules of its own pieces and the store suites beside them, which
# pass. Then those twelve one by one, each failing, with the line it fails on beside it; what must go on as it is,
# passing; the nine on master's planner, passing: it keeps that work, under ids of its own; and what must go on as it is
# on master's planner too, read for what changes. Then the generated sessions file as an ordinary run has it, and each
# rule of this change taken out alone, the cases named for it failing.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
RULES="$S/lib/__tests__/unheard-save.test.ts $S/lib/__tests__/replacement-identity.test.ts $S/lib/__tests__/name-based-uuid.test.ts"
STORE="$S/stores/__tests__/editor-store-leaving.test.ts $S/stores/__tests__/editor-store-conflict-choice.test.ts $S/stores/__tests__/editor-store-live.test.ts"
KEPT="a table a colleague keeps, which the person had put back with Undo and taken away again before any save sent it"
LANDS="lands on the colleague's row when the person then puts it back with Undo"
REMOVED="a table the person took away, the save's answer lost, that a newer copy still holds"
PUT_BACK="stays when the colleague put it back with Undo under its own id"
UNKNOWN="stays on the person's page when two or more saves came since"
ONE_SINCE="is taken away again when one other save is all that came since"
NINE="a table someone put back after it was taken away keeps the work"
GOES_ON="is taken away by a colleague who saw it stand|is taken away by a colleague whose page had read it put back|goes when the person who put it back takes it away again|stands once when the person's own removal of it was given up|stands as the later save has it when two people|stands as a colleague who chose to keep their version|is saved by nobody again once two people|leaves removed a table taken away and put back while a save was out"
# One named case, and the lines of the test file it stopped on, if it did.
named_case() {
  lab_step "$1" - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$2"
  lab_note "$1 stops at: $(sed 's/\x1b\[[0-9;]*m//g' "$LAB_OUT/logs/$LAB_CHAIN-$1.log" | grep -a -oE 'piece-identity\.test\.ts:[0-9]+:[0-9]+' | awk '!seen[$0]++' | head -n 3 | tr '\n' ' ')"
}
mkdir -p "$LAB_OUT/notes"
lab_note "this head: every step but named-cases exits 0; there exactly the twelve cases below fail"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose $RULES
lab_step store-suites - packages/web npx vitest run --reporter=verbose $STORE
lab_note "a table put back, lost to a removal that had not seen it: each of the nine steps below fails, one test each"
named_case never-admitted-to-the-room "keeps the work on it when a person the live room never admits"
named_case read-back-untouched-before-the-work "keeps the work on it when a colleague was taking it away, and their page had read it put back"
named_case put-back-and-moved-in-one-save "keeps the work on it when one save put it back and moved it"
named_case two-put-backs-meet "keeps the work of the person who put it back when a colleague had put it back before them"
named_case kept-over-a-put-back-its-maker-takes-away "keeps the work of a colleague who kept their version with it"
named_case own-put-back-never-heard "keeps the work of a colleague who put it back when the person had put it back too, unheard"
named_case put-back-while-a-save-was-out "keeps the work on it when it was taken away and put back while a save was out"
named_case the-second-time-round "keeps the work on it the second time it is put back"
named_case stepped-forward-and-back-over-it "keeps the work on it when the person stepped forward and back over it"
lab_note "two people each put it back: each of the three steps below fails, one test each"
named_case untouched-after-the-colleagues-work "stands as the colleague who put it back first left it"
named_case untouched-before-the-persons-work "stands as the person who put it back last left it"
named_case untouched-and-the-first-taking-it-away "stands when the colleague who put it back first was taking it away again"
lab_note "what goes on as it is: the step below passes, nine tests"
lab_step what-goes-on-as-it-is - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$GOES_ON"
lab_note "the nine on master's planner: the step below passes, nine tests (it keeps that work, as a second row where two put it back)"
lab_old "$MASTER" $PLANNER_ON_MASTER
lab_step the-nine-on-master - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$NINE"
lab_note "what goes on as it is, on master's planner: read, not passed; each case that fails there says what this change alters"
lab_old "$MASTER" $PLANNER_ON_MASTER
named_case what-goes-on-on-master "$GOES_ON"
lab_note "the sessions as an ordinary run has them: read, not passed yet (the known older sessions are not listed yet)"
lab_step sessions-as-ci-runs-them - packages/web env LAB_VARIANT=ci-default npx vitest run --reporter=verbose "$SESSIONS"
lab_note "each rule taken out alone: every step below fails, on the cases named for it"
lab_step identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_step step-back-beside-the-row a-step-back-beside-the-colleagues-row packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LANDS"
lab_step removal-sent-again-over-a-put-back a-removal-sent-again-over-a-table-put-back packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK|$UNKNOWN"
lab_step removal-given-up-one-revision-on a-removal-given-up-one-revision-on packages/web npx vitest run --reporter=verbose "$NAMED" -t "$ONE_SINCE"
lab_note "earlier cases on the heads before them: both steps below fail (the kept table on four cases; the removals on the first and the third)"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step kept-cases-on-the-head-before - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_step removal-cases-on-the-head-before-them - packages/web bash ../../.audit-lab/with-old.sh "$NAMED" -t "$REMOVED"
