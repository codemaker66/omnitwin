#!/usr/bin/env bash
# The sales desks, chain 4: the second half of the whole web suite, as CI's web job runs it, and the web package's own
# lint command whole. Then the cases of the notices and of the competitor form's hints; each rule taken out alone,
# failing the case named for it; the same cases on the code of the head before these repairs and on the default
# branch's code, each failing at its own expectation.
set -u
. .audit-lab/lib.sh
BEFORE=6294a34227d88d241e06149f47af12daf1983c40
MASTER=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
WATCH=src/components/dashboard/pricing/__tests__/CompetitorWatch.test.tsx
BOX=src/components/shared/__tests__/ToastContainer.test.tsx
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts
D=packages/web/src/components/dashboard
S=packages/web/src/stores

lab_note "the change: every step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step notice-and-hint-cases - packages/web npx vitest run --reporter=verbose "$SIGNOUT" "$BOX" "$WATCH"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-notice-not-stamped notice-not-stamped-with-its-person packages/web npx vitest run --reporter=verbose "$PIPE" -t "stamps a notice that stays"
lab_step fault-notice-not-stamped-signed-out notice-not-stamped-with-its-person packages/web npx vitest run --reporter=verbose "$PIPE" -t "shows the next person who signs in nothing"
lab_step fault-store-ignores-the-person notices-ignore-the-person-they-name packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that arrives after its person signed out"
lab_step fault-store-ignores-the-person-named notices-ignore-the-person-they-name packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice only to the person who raised it"
lab_step fault-notices-never-told notices-never-told-who-is-signed-in packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice only to the person who raised it"
lab_step fault-dismiss-name-cut-at-full-stop dismiss-name-cut-at-first-full-stop packages/web npx vitest run --reporter=verbose "$BOX" -t "names each notice from its start"
lab_step fault-competitor-hints-name-no-field competitor-hints-describe-no-field packages/web npx vitest run --reporter=verbose "$WATCH" -t "ties each Saved elsewhere hint to the field it speaks of"
lab_step fault-competitor-tier-hint-names-no-group competitor-tier-hint-describes-no-group packages/web npx vitest run --reporter=verbose "$WATCH" -t "ties each Saved elsewhere hint to the field it speaks of"

lab_note "the head before these repairs (${BEFORE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BEFORE" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step before-notice-after-sign-out - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that arrives after its person signed out"
lab_old "$BEFORE" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step before-notice-shown-to-another - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice only to the person who raised it"
lab_old "$BEFORE" "$D/PipelineDesk.tsx" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step before-notice-not-stamped - packages/web npx vitest run --reporter=verbose "$PIPE" -t "stamps a notice that stays"
lab_old "$BEFORE" "$D/PipelineDesk.tsx" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step before-next-person-after-sign-out - packages/web npx vitest run --reporter=verbose "$PIPE" -t "shows the next person who signs in nothing"
lab_old "$BEFORE" packages/web/src/components/shared/ToastContainer.tsx
lab_step before-dismiss-name - packages/web npx vitest run --reporter=verbose "$BOX" -t "names each notice from its start"
lab_old "$BEFORE" "$D/pricing/CompetitorPanels.tsx"
lab_step before-competitor-hints - packages/web npx vitest run --reporter=verbose "$WATCH" -t "ties each Saved elsewhere hint to the field it speaks of"

lab_note "the default branch's web files (${MASTER:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$MASTER" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step master-notice-after-sign-out - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "drops a notice that arrives after its person signed out"
lab_old "$MASTER" "$S/toast-store.ts" "$S/auth-store.ts"
lab_step master-notice-shown-to-another - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "shows a notice only to the person who raised it"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts "$S/toast-store.ts" "$S/auth-store.ts"
lab_step master-notice-not-stamped - packages/web npx vitest run --reporter=verbose "$PIPE" -t "stamps a notice that stays"
lab_old "$MASTER" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts "$S/toast-store.ts" "$S/auth-store.ts"
lab_step master-next-person-after-sign-out - packages/web npx vitest run --reporter=verbose "$PIPE" -t "shows the next person who signs in nothing"
lab_old "$MASTER" packages/web/src/components/shared/ToastContainer.tsx
lab_step master-dismiss-name - packages/web npx vitest run --reporter=verbose "$BOX" -t "names each notice from its start"
lab_old "$MASTER" "$D/pricing/CompetitorPanels.tsx" "$D/pricing/PricingDesk.tsx" packages/web/src/api/competitor-watch.ts
lab_step master-competitor-hints - packages/web npx vitest run --reporter=verbose "$WATCH" -t "ties each Saved elsewhere hint to the field it speaks of"
