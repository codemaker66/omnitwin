#!/usr/bin/env bash
# Each of the API's rules taken out alone: every step below must fail, on the cases named for it.
set -u
. .audit-lab/lib.sh
BATCH=src/__tests__/placed-object-batch-postgres.test.ts
IDENTITY=(-t "identity its planner made")
lab_step identity-ignored a-new-piece-stored-under-an-id-of-the-databases packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step row-here-not-taken an-identity-standing-here-not-taken-for-that-row packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step other-layouts-row-taken an-identity-of-another-layout-taken-for-this-ones packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step existing-row-inserted-again an-identity-already-a-row-inserted-again packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step one-identity-twice one-identity-twice-stored-twice packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step answer-out-of-order new-pieces-answered-out-of-order packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step floor-rule-blind the-floor-rule-blind-to-identities packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step guest-held-note-shown a-guest-answer-showing-a-held-note packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step identity-in-capitals an-identity-in-capitals-taken-as-sent packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
