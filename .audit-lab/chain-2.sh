#!/usr/bin/env bash
# The same suites, as committed, on the default branch's sources: which of the cases fail there is what this counts.
set -u
. .audit-lab/lib.sh
DEFAULT_BRANCH=27c17a0b291e02cb71f9b199e312bbb680500f93
SOURCES=(packages/api/src/services/dietary-retention.ts packages/api/src/services/piece-note-retention.ts packages/api/src/services/people-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts)
lab_note "the default branch's sources under the change's own cases: each step fails, and its log names the cases"
lab_old "$DEFAULT_BRANCH" "${SOURCES[@]}"
lab_step retention-suite-on-the-default-branch - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-postgres.test.ts
lab_old "$DEFAULT_BRANCH" "${SOURCES[@]}"
lab_step suites-beside-it-on-the-default-branch - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts
