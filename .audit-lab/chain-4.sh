#!/usr/bin/env bash
# The shared types of the first step (their suite, two planted faults, the new cases on the default branch's
# schemas), the types and API typechecks, eslint on the changed types and API files, the API tests that walk the
# source tree, and the repository's tooling tests.
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
CONTRACT=src/__tests__/event-day-ops.test.ts
lab_note "the change: every step exits 0"
lab_step types-suite - packages/types npx vitest run
lab_note "each fault must fail the case named for it"
lab_step fault-issue-detail-held-to-public-wording issue-detail-held-to-public-wording packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are read in an issue, on the board"
lab_step fault-escalation-notes-held-to-public-wording escalation-notes-held-to-public-wording packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "are read in an issue, on the board"
lab_note "the staff's-words cases on the default branch's schemas: two fail (reading), two pass (inputs refuse, the rule kept on the rest)"
lab_old "$BEFORE" packages/types/src/event-day-ops.ts
lab_step contract-before - packages/types npx vitest run --reporter=verbose "$CONTRACT" -t "staff's own words"
lab_note "the change: every step exits 0"
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step types-eslint-changed - packages/types npx eslint src/event-day-ops.ts src/ops-compiler.ts src/index.ts "$CONTRACT"
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/event-day-ops.ts src/services/event-day-ops.ts src/services/event-day-staff-words.ts src/__tests__/event-day-ops.test.ts src/__tests__/event-day-staff-words.test.ts src/__tests__/event-day-staff-words-postgres.test.ts src/scripts/run-platform-postgres-tests.ts
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
