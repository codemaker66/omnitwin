#!/usr/bin/env bash
# The named cases and the suites beside them, the piece identities' named cases and rules included; the two new
# history cases on the history engine as the default branch has it (they must fail, and only they); then each planted
# fault of this change and of the piece identities', run against the case named for it.
set -u
. .audit-lab/lib.sh
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
W=src/lib/layout-live/__tests__
S=src/stores/__tests__
NAMED=$W/piece-identity.test.ts
CHOICE=$S/editor-store-conflict-choice.test.ts
LIVE=$S/editor-store-live.test.ts
LEAVING=$S/editor-store-leaving.test.ts
KEPT=$S/editor-store-kept-copies.test.ts
lab_note "the change: every step here exits 0"
lab_step identity-cases-and-rules - packages/web npx vitest run $NAMED src/lib/__tests__/unheard-save.test.ts src/lib/__tests__/replacement-identity.test.ts src/lib/__tests__/name-based-uuid.test.ts
lab_step history - packages/web npx vitest run src/lib/__tests__/editor-history.test.ts src/lib/__tests__/change-history-model.test.ts
lab_step live-store-and-client - packages/web npx vitest run $LIVE $W/live-client.test.ts $W/live-document.test.ts $W/changed-over-colleague.test.ts
lab_step leaving-and-kept-copies - packages/web npx vitest run $LEAVING $KEPT $CHOICE $S/editor-store-save-facts.test.ts src/lib/__tests__/kept-copies.test.ts src/lib/__tests__/anonymous-planner-draft.test.ts src/lib/__tests__/planner-draft-storage.test.ts
lab_step reload-after-a-clash-and-a-plan-that-would-not-load - packages/web npx vitest run src/__tests__/editor-store.test.ts src/__tests__/EditorPage.load-failure.test.tsx src/__tests__/EditorPage.load-failure-bridge.test.tsx src/__tests__/EditorPage.sign-in-claim.test.tsx src/__tests__/save-error-toast-timeline.test.tsx
lab_step address-hold - packages/web npx vitest run src/__tests__/EditorPage.address-hold.test.tsx
lab_note "the history engine as the default branch has it: the step must fail on the two new cases that never put back a second copy, and only on them"
lab_old "$MASTER" packages/web/src/lib/editor-history.ts
lab_step history-default-branch - packages/web npx vitest run src/lib/__tests__/editor-history.test.ts
lab_note "planted faults of this change: each step must fail, on the case named"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run "$2" -t "$3"; }
caught a-failed-load-lets-go-of-kept-work $NAMED "keeps the work on this device when a reload cannot read the layout"
caught yield-kept-after-removal $LIVE "keeps a table taken away after a colleague's change to it taken away"
caught undo-puts-back-a-second-copy src/lib/__tests__/editor-history.test.ts "never puts back"
caught second-removal-brings-back $W/live-client.test.ts "leaves an object this person deleted deleted when the later remote write deletes it too"
caught kept-copy-forgets-what-was-sent $LEAVING "keeps a dressing taken off after its save was stored unheard off, though the page went"
caught removal-taken-as-the-server-holds-it $LEAVING "naming a colleague's move of it since"
caught removal-settled-for-the-colleague $LEAVING "naming a colleague's move of it since"
caught put-back-taken-as-the-server-holds-it $LEAVING "naming a colleague's change of it since"
caught put-back-settled-for-the-colleague $LEAVING "naming a colleague's change of it since"
caught never-landed-named-as-changed $LEAVING "names no change to a table whose save never landed"
caught overlap-counts-what-both-agree-on src/lib/__tests__/kept-copies.test.ts "where the server already holds a piece as an older copy left it"
caught older-copies-always-ask $KEPT "brings back a tab's work from an older version beside a newer tab's with no question"
caught overlap-left-unnamed $KEPT "asks about a tab's change from an older version to a piece the server has changed since"
lab_note "planted faults of the piece identities: each step must fail, on the case named"
caught a-put-back-copy-takes-its-row-while-the-row-may-be-gone $NAMED "stands once, where the colleague left it"
caught a-move-of-the-put-back-copy-leaves-its-row-given-up $NAMED "keeps the person's move of the table they put back"
caught a-save-sent-again-leaves-flight-between-sendings $NAMED "keeps a person who waits for the save waiting while it goes again"
caught an-answer-gives-up-identities-the-save-did-not-send $LEAVING "gives up nothing when the answer names the identity of a table taken away"
caught a-held-table-kept-at-the-persons-place $NAMED "stays where the person's stored move put it when their next save meets that move"
caught a-random-replacement-again $NAMED "stands once when two people each put it back with Undo|stands once when one puts it back with Undo after the other kept their version|goes under the next replacement when the first is taken too"
caught a-copy-holding-the-replacement-not-followed $NAMED "stands once when two people each put it back with Undo"
caught a-step-back-beside-the-standing-replacement $NAMED "stands once when one puts it back with Undo after the other kept their version"
caught an-own-removal-forgotten-when-a-copy-is-taken-in $NAMED "puts back with Undo a table whose taking away was stored unheard, after the page has taken in the stored copy|stands once, where the colleague left it, when the person puts it back with Undo after taking in"
caught a-rebuilt-piece-taken-for-a-change $NAMED "leaves the table to the colleague when the person drags another one on the page"
lab_step fault-keep-mine-brings-a-piece-back-under-a-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web npx vitest run $CHOICE $LIVE $NAMED -t "places again under its own id|kept their version"
lab_step fault-a-piece-back-under-its-old-id-is-known-by-the-one-between a-piece-back-under-its-old-id-is-known-by-the-one-between packages/web npx vitest run $CHOICE $LIVE
lab_step fault-a-yielded-row-stands-beside-its-own-copy a-yielded-row-stands-beside-its-own-copy packages/web npx vitest run $CHOICE $LIVE
