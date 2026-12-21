#!/usr/bin/env bash
# The sales desks, chain 3: the first half of the whole web suite, as CI's web job runs it, and the web typecheck.
# Then the cases of the Pipeline desk and of the notices beside them, alone and in another order; each rule of the
# deal panel taken out alone, failing the case named for it; the same cases on the code of the head before these
# repairs and on the default branch's code, each failing at its own expectation.
set -u
. .audit-lab/lib.sh
BEFORE=6294a34227d88d241e06149f47af12daf1983c40
MASTER=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
ASYNC=src/components/dashboard/__tests__/DashboardAsyncAccessibility.test.tsx
WATCH=src/components/dashboard/pricing/__tests__/CompetitorWatch.test.tsx
BOX=src/components/shared/__tests__/ToastContainer.test.tsx
TOASTS=src/stores/__tests__/toast-store.test.ts
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts
D=packages/web/src/components/dashboard

lab_note "the change: every step exits 0"
lab_step web-suite-first-half - . pnpm --filter @omnitwin/web run test --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step desk-and-notice-cases - packages/web npx vitest run --reporter=verbose "$PIPE" "$REV" "$ASYNC" "$WATCH" "$BOX" "$TOASTS" "$SIGNOUT"
lab_step desk-and-notice-cases-shuffled - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=915 "$SIGNOUT" "$TOASTS" "$BOX" "$WATCH" "$ASYNC" "$REV" "$PIPE"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-step-and-date-judged-apart deal-step-and-date-judged-apart packages/web npx vitest run --reporter=verbose "$PIPE" -t "refuses the words a person rewrote when a colleague set only the date"
lab_step fault-date-alone-judged-apart deal-step-and-date-judged-apart packages/web npx vitest run --reporter=verbose "$PIPE" -t "names the words it saw when only the date is changed"
lab_step fault-away-judged-by-the-deal deal-away-judged-by-the-deal packages/web npx vitest run --reporter=verbose "$PIPE" -t "says a save refused meanwhile in a notice holding the figure"
lab_step fault-reopened-deal-not-saving reopened-deal-shows-no-save-out packages/web npx vitest run --reporter=verbose "$PIPE" -t "holds a second Save while the first is still out"
lab_step fault-second-save-goes second-save-not-held-per-deal packages/web npx vitest run --reporter=verbose "$PIPE" -t "holds a second Save while the first is still out"
lab_step fault-deal-hints-name-no-field deal-hints-describe-no-field packages/web npx vitest run --reporter=verbose "$PIPE" -t "ties each Saved elsewhere hint to the field it speaks of"
lab_step fault-deal-date-hint-names-no-field deal-date-hint-describes-no-field packages/web npx vitest run --reporter=verbose "$PIPE" -t "ties each Saved elsewhere hint to the field it speaks of"

lab_note "the head before these repairs (${BEFORE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BEFORE" "$D/pipeline/DealPanel.tsx"
lab_step before-words-rewritten-over-a-date - packages/web npx vitest run --reporter=verbose "$PIPE" -t "refuses the words a person rewrote when a colleague set only the date"
lab_old "$BEFORE" "$D/pipeline/DealPanel.tsx"
lab_step before-date-changed-alone - packages/web npx vitest run --reporter=verbose "$PIPE" -t "names the words it saw when only the date is changed"
lab_old "$BEFORE" "$D/PipelineDesk.tsx"
lab_step before-leave-and-come-back-refusal - packages/web npx vitest run --reporter=verbose "$PIPE" -t "says a save refused meanwhile in a notice holding the figure"
lab_old "$BEFORE" "$D/PipelineDesk.tsx"
lab_step before-second-save-while-one-is-out - packages/web npx vitest run --reporter=verbose "$PIPE" -t "holds a second Save while the first is still out"
lab_old "$BEFORE" "$D/pipeline/DealPanel.tsx"
lab_step before-deal-hints - packages/web npx vitest run --reporter=verbose "$PIPE" -t "ties each Saved elsewhere hint to the field it speaks of"

lab_note "the default branch's web files (${MASTER:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step master-words-rewritten-over-a-date - packages/web npx vitest run --reporter=verbose "$PIPE" -t "refuses the words a person rewrote when a colleague set only the date"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step master-date-changed-alone - packages/web npx vitest run --reporter=verbose "$PIPE" -t "names the words it saw when only the date is changed"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step master-leave-and-come-back-refusal - packages/web npx vitest run --reporter=verbose "$PIPE" -t "says a save refused meanwhile in a notice holding the figure"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step master-second-save-while-one-is-out - packages/web npx vitest run --reporter=verbose "$PIPE" -t "holds a second Save while the first is still out"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step master-deal-hints - packages/web npx vitest run --reporter=verbose "$PIPE" -t "ties each Saved elsewhere hint to the field it speaks of"
