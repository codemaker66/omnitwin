#!/usr/bin/env bash
# Each of the API's rules taken out alone: every step below must fail, on the cases named for it.
set -u
. .audit-lab/lib.sh
BATCH=src/__tests__/placed-object-batch-postgres.test.ts
IDENTITY=(-t "identity its planner made")
lab_step identity-ignored a-new-piece-stored-under-an-id-of-the-databases packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step row-here-not-taken an-identity-standing-here-not-taken-for-that-row packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
# The same fault, seen by the case of a save sent again: the rows come after the piece placed since.
lab_step sent-again-stored-afresh an-identity-standing-here-not-taken-for-that-row packages/api npx vitest run "$BATCH" -t "stands once when the same save is sent again"
lab_step other-layouts-row-taken an-identity-of-another-layout-taken-for-this-ones packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step existing-row-inserted-again an-identity-already-a-row-inserted-again packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step one-identity-twice one-identity-twice-stored-twice packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step answer-out-of-order new-pieces-answered-out-of-order packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step floor-rule-blind the-floor-rule-blind-to-identities packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step guest-held-note-shown a-guest-answer-showing-a-held-note packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step identity-in-capitals an-identity-in-capitals-taken-as-sent packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_note "the rules added in review"
lab_step id-in-capitals an-id-in-capitals-taken-as-sent packages/api npx vitest run "$BATCH" -t "whatever letters a piece.s id came in"
lab_step named-twice-answered-twice a-row-named-twice-answered-twice packages/api npx vitest run "$BATCH" -t "by its row.s id and by its identity"
lab_step taken-identity-kept-quiet a-taken-identity-answered-as-saved packages/api npx vitest run "$BATCH" -t "refuses the save whole, naming it"
lab_step identities-in-batch-order identities-stored-in-the-order-sent packages/api npx vitest run "$BATCH" -t "takes its identities in one order"
lab_step both-at-once-taken an-id-and-an-identity-at-once-taken packages/api npx vitest run "$BATCH" -t "with an id and an identity both"
lab_note "the checkout is back: exits 0"
lab_step batch-suite-after-the-faults - packages/api npx vitest run "$BATCH"
