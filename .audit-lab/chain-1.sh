#!/usr/bin/env bash
# The planner's named cases and the rules of its own pieces on this head; the new cases on the pushed head's sources,
# each failing on the line named for it; then each new rule taken out alone, the case named for it failing. The pieces
# brought back after another layout took their id are among them.
set -u
. .audit-lab/lib.sh
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
WEB=packages/web/src
NAMED=src/lib/layout-live/__tests__/piece-identity.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
HELD="stays where the person's stored move put it when their next save meets that move"
PUT_BACK="leaves a table put back with Undo where a colleague moved it after the save that stored it again went unanswered"
RELOADED="keeps a move made after a save that reaches the store only once the page has reloaded"
STAND_IN="refuses a piece named both ways, or by a name that is not a uuid, before it reads the revision"
READ_AS_MADE="reads a row put back under its own id as a piece made here"
NO_PROOF="proves nothing with a row put back under its own id"
KEPT_WORK="keeps the work on this device when a reload cannot read the layout"
BOTH_UNDO="stands once when two people each put it back with Undo"
UNDO_AFTER_KEEP="stands once when one puts it back with Undo after the other kept their version"
NEXT_REPLACEMENT="goes under the next replacement when the first is taken too"
REPLACED=src/lib/__tests__/replacement-identity.test.ts
NAME_BASED=src/lib/__tests__/name-based-uuid.test.ts
lab_note "this head: every step exits 0"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose "$RULES" "$REPLACED" "$NAME_BASED"
lab_note "the new cases on the pushed head's sources: every step below fails, on the line named for it"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step held-table-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$HELD"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step put-back-table-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK"
lab_old "$PUSHED" "$WEB/lib/unheard-save.ts"
lab_step put-back-table-on-the-pushed-rules - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK"
lab_old "$PUSHED" "$WEB/lib/unheard-save.ts"
lab_step read-as-made-here-on-the-pushed-rules - packages/web npx vitest run --reporter=verbose "$RULES" -t "$READ_AS_MADE"
lab_old "$PUSHED" "$WEB/lib/layout-live/__tests__/stand-in-layout.ts"
lab_step stand-in-order-on-the-pushed-stand-in - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$STAND_IN"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step both-undo-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$BOTH_UNDO"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step undo-after-keep-mine-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$UNDO_AFTER_KEEP"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step next-replacement-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$NEXT_REPLACEMENT"
lab_note "the whole named file on the pushed head's three sources: exactly seven cases fail, the new ones and the bounded resend; both reload cases pass"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/__tests__/stand-in-layout.ts"
lab_step named-cases-on-the-pushed-sources - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_note "each new rule taken out alone: every step below fails"
lab_step held-table-kept-at-the-persons-place a-held-table-kept-at-the-persons-place packages/web npx vitest run --reporter=verbose "$NAMED" -t "$HELD"
lab_step put-back-identity-not-recorded a-put-back-identity-not-recorded packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK"
lab_step put-back-row-not-read-as-made-here a-put-back-row-not-read-as-made-here packages/web npx vitest run --reporter=verbose "$NAMED" "$RULES" -t "$PUT_BACK|$READ_AS_MADE"
lab_step put-back-row-taken-as-proof a-put-back-row-taken-as-proof packages/web npx vitest run --reporter=verbose "$RULES" -t "$NO_PROOF"
lab_step kept-identities-read-as-put-back identities-kept-on-the-device-read-as-put-back packages/web npx vitest run --reporter=verbose "$NAMED" -t "$RELOADED"
lab_step malformed-save-after-its-revision a-malformed-save-read-after-its-revision packages/web npx vitest run --reporter=verbose "$NAMED" -t "$STAND_IN"
lab_step identity-not-checked-as-a-uuid an-identity-not-checked-as-a-uuid packages/web npx vitest run --reporter=verbose "$NAMED" -t "$STAND_IN"
lab_step failed-load-lets-go-of-kept-work a-failed-load-lets-go-of-kept-work packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT_WORK"
lab_step random-replacement-again a-random-replacement-again packages/web npx vitest run --reporter=verbose "$NAMED" -t "$BOTH_UNDO|$UNDO_AFTER_KEEP|$NEXT_REPLACEMENT"
lab_step replacement-in-a-copy-not-followed a-copy-holding-the-replacement-not-followed packages/web npx vitest run --reporter=verbose "$NAMED" -t "$BOTH_UNDO"
lab_step step-back-beside-the-replacement a-step-back-beside-the-standing-replacement packages/web npx vitest run --reporter=verbose "$NAMED" -t "$UNDO_AFTER_KEEP"
