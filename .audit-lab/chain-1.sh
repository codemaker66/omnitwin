#!/usr/bin/env bash
# The second step, which only lets the inputs take staff's own words: the shared types' suite, the event-day board's
# suite and the API's staff-words suite on the migrated database, two planted faults, the new contract case on the
# default branch's schemas, the typechecks and eslint on the files this step touches.
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
CONTRACT=src/__tests__/event-day-ops.test.ts
BOARD=src/__tests__/EventDayOpsPage.test.tsx
WORDS=src/__tests__/event-day-staff-words-postgres.test.ts
lab_note "the change: every step exits 0"
lab_step types-suite - packages/types npx vitest run
lab_step board-suite - packages/web npx vitest run --reporter=verbose "$BOARD"
lab_step staff-words-on-the-database - packages/api npx vitest run --reporter=verbose "$WORDS" src/__tests__/event-day-staff-words.test.ts
lab_step event-day-routes - packages/api npx vitest run src/__tests__/event-day-ops.test.ts src/__tests__/event-authority-routes.test.ts
lab_note "each fault must fail the case named for it"
lab_step fault-inputs-hold-staff-words-to-public-wording inputs-hold-staff-words-to-public-wording packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are taken on the way in"
lab_step fault-older-api-wording-refusal-drops-the-row older-api-wording-refusal-drops-the-row packages/web npx vitest run --reporter=verbose "$BOARD" -t "keeps a queued issue in staff's own words that"
lab_note "the contract case on the default branch's schemas: it must fail"
lab_old "$BEFORE" packages/types/src/event-day-ops.ts
lab_step contract-before - packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are taken on the way in"
lab_note "the change: every step exits 0"
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step types-eslint-changed - packages/types npx eslint src/event-day-ops.ts "$CONTRACT"
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/__tests__/event-day-ops.test.ts "$WORDS"
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js "$BOARD"
