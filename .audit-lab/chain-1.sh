#!/usr/bin/env bash
# The planner's named cases whole and the rules of its own pieces whole on this head; then each rule this change meets
# taken out alone, the cases named for it failing: a table put back while a colleague moves it, a save sent again, a
# refusal's identities, the replacements, the pieces brought back, a table held for a colleague.
set -u
. .audit-lab/lib.sh
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
RULES="$S/lib/__tests__/unheard-save.test.ts $S/lib/__tests__/replacement-identity.test.ts $S/lib/__tests__/name-based-uuid.test.ts"
LEAVING=$S/stores/__tests__/editor-store-leaving.test.ts
CHOICE=$S/stores/__tests__/editor-store-conflict-choice.test.ts
LIVE=$S/stores/__tests__/editor-store-live.test.ts
HELD="stays where the person's stored move put it when their next save meets that move"
WHILE_MOVED="stands once, where the colleague left it"
WAITING="keeps a person who waits for the save waiting while it goes again"
LATER_MOVE="keeps the person's move of the table they put back"
OTHER_DRAG="leaves the table to the colleague when the person drags another one on the page"
UNDO_CAUGHT_UP="puts back with Undo a table whose taking away was stored unheard, after the page has taken in the stored copy"
UNDO_CAUGHT_UP_HELD="stands once, where the colleague left it, when the person puts it back with Undo after taking in"
NOT_SENT="gives up nothing when the answer names the identity of a table taken away"
BOTH_UNDO="stands once when two people each put it back with Undo"
UNDO_AFTER_KEEP="stands once when one puts it back with Undo after the other kept their version"
NEXT_REPLACEMENT="goes under the next replacement when the first is taken too"
lab_note "this head: every step exits 0"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose $RULES
lab_step leaving-and-brought-back-suites - packages/web npx vitest run --reporter=verbose $LEAVING $CHOICE $LIVE
lab_note "each rule taken out alone: every step below fails, on the case named"
lab_step put-back-copy-takes-its-row a-put-back-copy-takes-its-row-while-the-row-may-be-gone packages/web npx vitest run --reporter=verbose "$NAMED" -t "$WHILE_MOVED"
lab_step own-removal-forgotten an-own-removal-forgotten-when-a-copy-is-taken-in packages/web npx vitest run --reporter=verbose "$NAMED" -t "$UNDO_CAUGHT_UP|$UNDO_CAUGHT_UP_HELD"
lab_step rebuilt-piece-taken-for-a-change a-rebuilt-piece-taken-for-a-change packages/web npx vitest run --reporter=verbose "$NAMED" -t "$OTHER_DRAG"
lab_step later-move-of-the-copy-lost a-move-of-the-put-back-copy-leaves-its-row-given-up packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LATER_MOVE"
lab_step resend-leaves-flight a-save-sent-again-leaves-flight-between-sendings packages/web npx vitest run --reporter=verbose "$NAMED" -t "$WAITING"
lab_step identities-not-sent-given-up an-answer-gives-up-identities-the-save-did-not-send packages/web npx vitest run --reporter=verbose "$LEAVING" -t "$NOT_SENT"
lab_step held-table-kept-at-the-persons-place a-held-table-kept-at-the-persons-place packages/web npx vitest run --reporter=verbose "$NAMED" -t "$HELD"
lab_step random-replacement-again a-random-replacement-again packages/web npx vitest run --reporter=verbose "$NAMED" -t "$BOTH_UNDO|$UNDO_AFTER_KEEP|$NEXT_REPLACEMENT"
lab_step replacement-in-a-copy-not-followed a-copy-holding-the-replacement-not-followed packages/web npx vitest run --reporter=verbose "$NAMED" -t "$BOTH_UNDO"
lab_step step-back-beside-the-replacement a-step-back-beside-the-standing-replacement packages/web npx vitest run --reporter=verbose "$NAMED" -t "$UNDO_AFTER_KEEP"
lab_step keep-mine-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web npx vitest run $CHOICE $LIVE $NAMED -t "places again under its own id|kept their version"
lab_step old-id-not-known-again a-piece-back-under-its-old-id-is-known-by-the-one-between packages/web npx vitest run $CHOICE $LIVE
lab_step row-beside-its-copy a-yielded-row-stands-beside-its-own-copy packages/web npx vitest run $CHOICE $LIVE
