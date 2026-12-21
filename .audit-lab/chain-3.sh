#!/usr/bin/env bash
# A deal moved to another stage, chain 3: the first half of the whole web suite, as CI's web job runs it, and the web
# typecheck. Then the Pipeline desk's cases, the move bridge's cases and the pages that hold the desk, alone and in
# another order, and the new cases four times more; each rule of the desk taken out alone, failing the case named for
# it; the same cases on the default branch's desk code, each failing at its own expectation.
set -u
. .audit-lab/lib.sh
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
BRIDGE=src/api/__tests__/crm-move-as-seen.test.ts
PAGES=src/pages/__tests__
ASYNC=src/components/dashboard/__tests__/DashboardAsyncAccessibility.test.tsx
D=packages/web/src/components/dashboard
CRM=packages/web/src/api/crm.ts
STEP_REFUSED="refuses a step on, says so, shows the colleague's step and date"
CLOSING_REFUSED="keeps the reason and who won that were typed when closing is refused"
DRAFT_REFUSED="says the proposal draft is made and the deal was not moved when drafting one meets"
AWAY_STEP="says a step on refused after the person moved to another deal"
AWAY_CLOSING="says closing a deal refused after the person moved to another deal"
OLDER_API="moves the deal when an API from before refuses what a move says it saw"
NEW="$STEP_REFUSED|$CLOSING_REFUSED|$DRAFT_REFUSED|$AWAY_STEP|$AWAY_CLOSING|$OLDER_API"
STEP_ON="offers only the moves the deal can make from where it stands"
WON="marks a deal won only with the reason it was"
LOST="marks a deal lost with who won and any figure"
NO_WINNER="asks for another venue's name, and marks a deal lost without a winner"
DRAFT="drafts a proposal from a qualified deal and moves it on"

lab_note "the change: every step exits 0"
lab_step web-suite-first-half - . pnpm --filter @omnitwin/web run test --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step desk-cases - packages/web npx vitest run --reporter=verbose "$PIPE" "$BRIDGE" "$ASYNC" "$PAGES/DashboardPage.clients-link.test.tsx" "$PAGES/DashboardPage.clients-search.test.tsx" "$PAGES/DashboardPage.venue.test.tsx"
lab_step desk-cases-shuffled - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=966 "$PAGES/DashboardPage.venue.test.tsx" "$ASYNC" "$BRIDGE" "$PIPE"
lab_step new-cases-four-times - packages/web bash -c 'for n in 1 2 3 4; do npx vitest run --reporter=verbose "$0" -t "$1" || exit 1; done' "$PIPE" "$NEW"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-move-says-nothing-of-what-it-saw move-says-nothing-of-what-it-saw packages/web npx vitest run --reporter=verbose "$PIPE" -t "$STEP_REFUSED"
lab_step fault-draft-move-says-nothing draft-move-says-nothing-of-what-it-saw packages/web npx vitest run --reporter=verbose "$PIPE" -t "$DRAFT_REFUSED"
lab_step fault-refused-move-takes-the-form-away refused-move-takes-the-form-away packages/web npx vitest run --reporter=verbose "$PIPE" -t "$CLOSING_REFUSED"
lab_step fault-refused-move-does-not-show-the-deal refused-move-does-not-show-the-deal packages/web npx vitest run --reporter=verbose "$PIPE" -t "$STEP_REFUSED"
lab_step fault-refused-draft-not-said refused-draft-not-said packages/web npx vitest run --reporter=verbose "$PIPE" -t "$DRAFT_REFUSED"
lab_step fault-refused-draft-puts-the-editor-away refused-draft-puts-the-editor-away packages/web npx vitest run --reporter=verbose "$PIPE" -t "$DRAFT_REFUSED"
lab_step fault-closing-refusal-says-nothing-of-kept-words closing-refusal-does-not-say-words-are-kept packages/web npx vitest run --reporter=verbose "$PIPE" -t "$CLOSING_REFUSED"

lab_note "the default branch's desk files (${BASE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-step-refused - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$STEP_REFUSED"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-closing-refused - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$CLOSING_REFUSED"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-draft-refused - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$DRAFT_REFUSED"
lab_note "the cases that held the old body of a move now hold what it says it saw: each fails on the default branch's code"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-step-on - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$STEP_ON"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-won - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$WON"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-lost - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$LOST"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-lost-without-a-winner - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$NO_WINNER"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-draft - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$DRAFT"
