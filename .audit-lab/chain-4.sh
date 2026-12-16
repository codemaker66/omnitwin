#!/usr/bin/env bash
# A Diary write says what the person saw: chain 4, the shared rule. The types package's suites, its typecheck and
# eslint on the changed types files, each part of the rule taken out alone, and the repository's tooling tests.
set -u
. .audit-lab/lib.sh
SEEN=src/__tests__/booking-seen.test.ts

lab_note "the change: every step exits 0"
lab_step types-tests - packages/types npx vitest run --reporter=verbose
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-eslint-changed - . npx eslint packages/types/src/booking.ts packages/types/src/__tests__/booking-seen.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

lab_note "each fault must fail the case named for it"
lab_step fault-what-is-set-refused what-is-being-set-not-accepted packages/types npx vitest run --reporter=verbose "$SEEN" -t "holds what was seen, or what is being set"
lab_step fault-instants-as-text instants-compared-as-text packages/types npx vitest run --reporter=verbose "$SEEN" -t "by the moment it names"
lab_step fault-seen-not-matched seen-fields-not-matched-to-the-change packages/types npx vitest run --reporter=verbose "$SEEN" -t "any other set of fields"
lab_step fault-standing-not-required step-standing-not-required packages/types npx vitest run --reporter=verbose "$SEEN" -t "only part of its standing"
