#!/usr/bin/env bash
# A deal moved to another stage, chain 1: the API on PostgreSQL and the shared types. The deal suite and the suites
# beside it on a second disposable server at the route database's port, as CI's API job runs them; the stage-race
# suite and the pipeline suites on the job's migrated database; the walk that finds pool work after a commit; the
# new cases four times more. Then each rule of the API and of the shared types taken out alone, failing the case
# named for it, and the new cases on the default branch's API and types files, each failing for its own reason.
set -u
. .audit-lab/lib.sh
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
T=src/__tests__
DEALS=$T/opportunities-postgres.test.ts
RACE=$T/deal-stage-race-postgres.test.ts
WALKED=$T/pool-work-after-a-commit.test.ts
SEEN=src/__tests__/deal-seen.test.ts
OPP=packages/api/src/routes/opportunities.ts
SPINE=packages/types/src/commercial-spine.ts
MOVE_REFUSED="when a move made on the step as it was arrives after it"
STEP_REFUSED="refuses a colleague's step saved on the step as it was once a move"
UNCHANGED="moves a deal as before when no colleague"
ONE_THING="judges a step and its date as one thing for a move"
LOCKED="judges a move under the deal's lock"
AT_ONCE="lets exactly one of two moves made at once"
SAME_STAGE="judges nothing of the step or date for a press"
OLD_PAGE="moves a deal from a page that says nothing"
NEW="$MOVE_REFUSED|$STEP_REFUSED|$UNCHANGED|$ONE_THING|$LOCKED|$AT_ONCE|$SAME_STAGE|$OLD_PAGE"
RULE="lets a move say what was seen of the step and its date it replaces"

lab_step route-database - . bash .audit-lab/route-db.sh
lab_note "the change: every step exits 0"
lab_step deal-suite - packages/api npx vitest run --reporter=verbose "$DEALS"
lab_step stage-race-suite - packages/api npx vitest run --reporter=verbose "$RACE"
lab_step pipeline-suite - packages/api npx vitest run --reporter=verbose "$T/crm-postgres.test.ts" "$T/opportunity-merge-race-postgres.test.ts" "$T/deal-stage-from-proposal-postgres.test.ts"
lab_step types-deal-seen - packages/types npx vitest run --reporter=verbose "$SEEN"
lab_step pool-work-walk - packages/api npx vitest run --reporter=verbose "$WALKED" "$T/refused-connection-answered-503.test.ts" "$T/notices-beside-the-request.test.ts"
lab_step new-cases-four-times - packages/api bash -c 'for n in 1 2 3 4; do npx vitest run --reporter=verbose "$0" -t "$1" || exit 1; done' "$DEALS" "$NEW"
lab_step deal-suite-again - packages/api npx vitest run --reporter=verbose "$DEALS" "$RACE"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-types-rule-refuses-a-move-that-says-what-it-saw move-may-not-say-what-it-saw-of-the-step packages/types npx vitest run --reporter=verbose "$SEEN" -t "$RULE"
lab_step fault-judgement-skipped move-seen-judgement-skipped packages/api npx vitest run --reporter=verbose "$DEALS" -t "$MOVE_REFUSED"
lab_step fault-row-not-locked move-row-not-locked-for-judgement packages/api npx vitest run --reporter=verbose "$DEALS" -t "$LOCKED"
lab_step fault-step-judged-before-the-stage move-step-judged-before-the-stage packages/api npx vitest run --reporter=verbose "$DEALS" -t "$AT_ONCE"
lab_step fault-step-not-judged move-step-not-judged packages/api npx vitest run --reporter=verbose "$DEALS" -t "$MOVE_REFUSED"
lab_step fault-date-not-judged move-date-not-judged packages/api npx vitest run --reporter=verbose "$DEALS" -t "$ONE_THING"
lab_step fault-step-it-brings-refused move-refused-over-the-step-it-brings packages/api npx vitest run --reporter=verbose "$DEALS" -t "$ONE_THING"
lab_step fault-press-on-the-same-stage-judged press-on-the-same-stage-judged packages/api npx vitest run --reporter=verbose "$DEALS" -t "$SAME_STAGE"

lab_note "the default branch's shared types rule with the new case: it must fail"
lab_old "$BASE" "$SPINE"
lab_step before-types-rule - packages/types npx vitest run --reporter=verbose "$SEEN" -t "$RULE"

lab_note "the default branch's shared types and API files (${BASE:0:9}) with the new cases: each must fail, for its own reason"
lab_old "$BASE" "$SPINE"
lab_step types-built-as-before - . pnpm --filter @omnitwin/types build
lab_old "$BASE" "$OPP"
lab_step before-refused-move - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$MOVE_REFUSED"
lab_old "$BASE" "$OPP"
lab_step before-step-saved-after-a-move - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$STEP_REFUSED"
lab_old "$BASE" "$OPP"
lab_step before-unchanged-move - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$UNCHANGED"
lab_old "$BASE" "$OPP"
lab_step before-step-and-date-as-one-thing - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$ONE_THING"
lab_old "$BASE" "$OPP"
lab_step before-move-under-the-lock - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$LOCKED"
lab_old "$BASE" "$OPP"
lab_step before-two-moves-at-once - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$AT_ONCE"
lab_old "$BASE" "$OPP"
lab_step before-press-on-the-same-stage - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$SAME_STAGE"
lab_note "on the default branch this passes, as it should: a page that says nothing of what it saw moves a deal as it always did"
lab_old "$BASE" "$OPP"
lab_step before-old-page-moves-as-before - packages/api npx vitest run --reporter=verbose "$DEALS" -t "$OLD_PAGE"
