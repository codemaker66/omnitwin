#!/usr/bin/env bash
# The sales desks keep a colleague's work, chain 3: the shared types and the web desks. The types' suites, typecheck
# and own lint command whole; the desks' and their clients' tests with every dashboard and API client test beside
# them, and again in another order; each rule taken out alone, failing the case named for it; the new cases on the
# default branch's files, each failing for its own reason.
set -u
. .audit-lab/lib.sh
BEFORE=0a2c1551d9a305495019755da2eb8ea5b59720a2
DEAL_T=src/__tests__/deal-seen.test.ts
COMP_T=src/__tests__/competitor-seen.test.ts
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
WATCH=src/components/dashboard/pricing/__tests__/CompetitorWatch.test.tsx
BRIDGE=src/api/__tests__/competitor-change-as-seen.test.ts
CFMT=src/components/dashboard/clients/__tests__/clients-desk-format.test.ts
TOASTS=src/stores/__tests__/toast-store.test.ts
D=packages/web/src/components/dashboard

lab_note "the change: every step exits 0"
lab_step types-tests - packages/types npx vitest run --reporter=verbose
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint
lab_step desk-cases - packages/web npx vitest run --reporter=verbose "$PIPE" "$REV" "$WATCH" "$BRIDGE" "$CFMT" "$TOASTS"
lab_step dashboard-and-clients-beside - packages/web npx vitest run src/components/dashboard src/api src/stores src/components/shared
lab_step desk-cases-reversed - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=915 "$TOASTS" "$CFMT" "$BRIDGE" "$WATCH" "$REV" "$PIPE"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-deal-what-is-set deal-what-is-set-not-accepted packages/types npx vitest run --reporter=verbose "$DEAL_T" -t "lets a change through when the colleague set"
lab_step fault-deal-due-as-text deal-due-compared-as-text packages/types npx vitest run --reporter=verbose "$DEAL_T" -t "reads a due moment by the instant it names"
lab_step fault-deal-fields-not-matched deal-seen-fields-not-matched packages/types npx vitest run --reporter=verbose "$DEAL_T" -t "takes what was seen of exactly the fields a change names"
lab_step fault-competitor-what-is-set competitor-what-is-set-not-accepted packages/types npx vitest run --reporter=verbose "$COMP_T" -t "names a field a colleague changed since"
lab_step fault-editor-sends-every-field deal-editor-sends-every-field packages/web npx vitest run --reporter=verbose "$PIPE" -t "sends only the words"
lab_step fault-editor-seen-follows-panel deal-editor-seen-follows-the-panel packages/web npx vitest run --reporter=verbose "$PIPE" -t "says what was seen when the editor opened"
lab_step fault-refusal-closes-editor deal-refusal-closes-the-editor packages/web npx vitest run --reporter=verbose "$PIPE" -t "sends only the words"
lab_step fault-refusal-read-as-failure deal-refusal-read-as-a-failure packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps the value typed beside the colleague's"
lab_step fault-value-base-not-moved deal-value-base-not-moved-to-what-was-shown packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps the value typed beside the colleague's"
lab_step fault-closed-elsewhere-drops-words deal-closed-elsewhere-drops-the-words packages/web npx vitest run --reporter=verbose "$PIPE" -t "also closed the deal"
lab_step fault-form-sends-every-field competitor-form-sends-every-field packages/web npx vitest run --reporter=verbose "$WATCH" -t "sends only the reason the manager changed"
lab_step fault-form-keeps-old-page competitor-form-keeps-the-old-page packages/web npx vitest run --reporter=verbose "$WATCH" -t "takes the page they set"
lab_step fault-bridge-never-resends competitor-bridge-never-resends packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "once more without it"
lab_step fault-won-reads-only-stage won-figure-reads-only-the-stage packages/web npx vitest run --reporter=verbose "$CFMT" -t "keeps a won deal in the won figure"
lab_step fault-decisions-open decisions-open-while-the-version-loads packages/web npx vitest run --reporter=verbose "$REV" -t "while the submitted version is read"
lab_step fault-retry-not-beside retry-not-offered-beside-the-decisions packages/web npx vitest run --reporter=verbose "$REV" -t "offers the retry beside them"
lab_step fault-unshown-held-as-unread unshown-plan-held-as-unread packages/web npx vitest run --reporter=verbose "$REV" -t "cannot be shown here"
lab_step fault-sentence-outlives-editor refusal-sentence-outlives-the-editor packages/web npx vitest run --reporter=verbose "$PIPE" -t "takes the sentence away with the editor"
lab_step fault-refusal-on-deal-now-open refusal-shown-on-the-deal-now-open packages/web npx vitest run --reporter=verbose "$PIPE" -t "in a notice naming its deal"
lab_step fault-moved-on-notice-dropped deal-moved-on-notice-dropped packages/web npx vitest run --reporter=verbose "$PIPE" -t "in a notice naming its deal"
lab_step fault-spinner-cleared-by-left-behind deal-spinner-cleared-by-a-save-left-behind packages/web npx vitest run --reporter=verbose "$PIPE" -t "keeps the spinner of a save on the deal now open"
lab_step fault-deal-no-details-no-fields deal-no-details-fallback-finds-no-fields packages/web npx vitest run --reporter=verbose "$PIPE" -t "reads the deal when a refusal carries no details"
lab_step fault-competitor-no-details-no-fields competitor-no-details-fallback-finds-no-fields packages/web npx vitest run --reporter=verbose "$WATCH" -t "reads the watch when a refusal carries no details"
lab_step fault-ticks-kept-for-new-site check-ticks-kept-for-a-new-site packages/web npx vitest run --reporter=verbose "$WATCH" -t "allows nothing for a site a colleague put in since"
lab_step fault-allow-bridge-never-resends allow-bridge-never-resends packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "naming the site, and once more without it"
lab_step fault-away-notice-goes-by-itself away-notice-does-not-stay packages/web npx vitest run --reporter=verbose "$PIPE" -t "in a notice naming its deal"
lab_step fault-stay-ignored stay-option-ignored-by-the-notices packages/web npx vitest run --reporter=verbose "$TOASTS" -t "keeps a toast that stays until it is dismissed"
lab_step fault-left-desk-keeps-open-deal desk-left-keeps-the-open-deal packages/web npx vitest run --reporter=verbose "$PIPE" -t "because the person left the desk"
lab_step fault-away-notice-without-words away-notice-without-the-words packages/web npx vitest run --reporter=verbose "$PIPE" -t "in a notice naming its deal"
lab_step fault-none-held-too no-stored-version-held-too packages/web npx vitest run --reporter=verbose "$REV" -t "no submitted version on record"

lab_note "the default branch's web files (${BEFORE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BEFORE" "$D/pipeline/DealPanel.tsx" "$D/PipelineDesk.tsx" packages/web/src/api/crm.ts
lab_step before-deal-desk - packages/web npx vitest run --reporter=verbose "$PIPE" -t "a colleague's change to the same deal"
lab_old "$BEFORE" "$D/pricing/CompetitorPanels.tsx" "$D/pricing/PricingDesk.tsx" packages/web/src/api/competitor-watch.ts
lab_step before-competitor-form - packages/web npx vitest run --reporter=verbose "$WATCH" -t "sends only the reason the manager changed"
lab_old "$BEFORE" "$D/pricing/CompetitorPanels.tsx" "$D/pricing/PricingDesk.tsx" packages/web/src/api/competitor-watch.ts
lab_step before-allow-names-the-site - packages/web npx vitest run --reporter=verbose "$WATCH" -t "allows nothing for a site a colleague put in since"
lab_old "$BEFORE" "$D/clients/clients-desk-format.ts"
lab_step before-won-figure - packages/web npx vitest run --reporter=verbose "$CFMT" -t "keeps a won deal in the won figure"
lab_old "$BEFORE" "$D/ReviewsView.tsx" "$D/reviews/ReviewPanel.tsx"
lab_step before-review-hold - packages/web npx vitest run --reporter=verbose "$REV" -t "holds Approve, Ask for changes and Reject"
lab_old "$BEFORE" "$D/ReviewsView.tsx" "$D/reviews/ReviewPanel.tsx"
lab_step before-review-unshown - packages/web npx vitest run --reporter=verbose "$REV" -t "cannot be shown here"
lab_old "$BEFORE" "$D/ReviewsView.tsx" "$D/reviews/ReviewPanel.tsx"
lab_step before-review-retry - packages/web npx vitest run --reporter=verbose "$REV" -t "offers the retry beside them"
lab_note "on the default branch this passes, as it should: a layout with no stored version was already decided naming none"
lab_old "$BEFORE" "$D/ReviewsView.tsx" "$D/reviews/ReviewPanel.tsx"
lab_step before-review-no-version - packages/web npx vitest run --reporter=verbose "$REV" -t "no submitted version on record"
