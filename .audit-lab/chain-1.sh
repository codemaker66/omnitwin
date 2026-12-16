#!/usr/bin/env bash
# The event-day board's queue after its review: the typecheck, the web package's own lint, the board's and the sheet's
# suites, and each part of the rule for a refused row taken out alone, which must fail the case named for it.
set -u
. .audit-lab/lib.sh
BOARD=src/__tests__/EventDayOpsPage.test.tsx
SHEET=$(git ls-files 'packages/web/src/**/HallkeeperPage*.test.tsx' 'packages/web/src/**/progress-sync-queue*.test.ts' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step board-suite - packages/web npx vitest run "$BOARD"
lab_step sheet-suites - packages/web npx vitest run $SHEET
lab_note "each fault must fail the case named for it"
lab_step forbidden-drops-a-queued-row forbidden-drops-a-queued-row packages/web npx vitest run "$BOARD" -t "refuses for the next person signed in"
lab_step own-refusal-keeps-the-row own-refusal-keeps-the-row packages/web npx vitest run "$BOARD" -t "refuses for the very person who made them"
lab_step nobodys-row-let-go a-row-of-nobodys-taken-for-ones-own packages/web npx vitest run "$BOARD" -t "with no author that the server refuses"
lab_step any-403-lets-go any-403-taken-for-the-servers-answer packages/web npx vitest run "$BOARD" -t "keeps the rows of the very person who made them"
lab_step sender-read-once the-sender-read-only-as-the-row-goes packages/web npx vitest run "$BOARD" -t "keeps the rows of the very person who made them"
