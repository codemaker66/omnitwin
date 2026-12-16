#!/usr/bin/env bash
# The new cases, three ways: on the candidate (every step exits 0); on the default branch's web sources, the
# files named taken as they were there (every step must fail, on the line the case is about); and on the
# candidate with one fault planted for each rule (every step must fail).
set -u
. .audit-lab/lib.sh
BEFORE=93151911cb8e55b55fedfabf9fc38066d575a279
S=packages/web/src

lab_note "the candidate: every step exits 0"
lab_step names-cases - packages/web npx vitest run src/test/control-names.test.ts src/components/dashboard/__tests__/DashboardLayout.names.test.tsx src/components/dashboard/__tests__/EnquiriesView.test.tsx src/components/dashboard/__tests__/EnquiriesReplyAlarm.test.tsx src/components/dashboard/__tests__/PipelineDesk.test.tsx src/components/dashboard/__tests__/ReviewsView.test.tsx src/components/dashboard/__tests__/ClientsDesk.test.tsx src/components/dashboard/pricing/__tests__/PricingDesk.test.tsx src/components/dashboard/pricing/__tests__/CompetitorWatch.test.tsx src/components/dashboard/rota/__tests__/RotaView.test.tsx src/components/dashboard/inventory/__tests__/InventoryPanel.test.tsx src/components/dashboard/changeovers/__tests__/ChangeoverSettings.test.tsx src/__tests__/EventArchitectPage.test.tsx
lab_step diary-cases - packages/web npx vitest run src/pages/diary/components/__tests__/BoardOverview.test.tsx src/pages/diary/components/__tests__/BoardAgenda.test.tsx src/pages/diary/components/__tests__/BoardGrid.test.tsx src/pages/diary/__tests__/DiaryBoardPage.test.tsx src/pages/diary/__tests__/DiaryBoardPage.render.test.tsx src/pages/diary/__tests__/welcome-panel-window.test.tsx
lab_step shell-and-structure-cases - packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.test.tsx src/components/dashboard/__tests__/DashboardLayout.keep-clear.test.tsx src/components/dashboard/__tests__/DashboardLayout.page-heading.test.tsx src/__tests__/global-css-date-field-focus.test.ts src/pages/__tests__/RoomsHomePage.test.tsx src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx src/__tests__/error-boundary.test.tsx src/components/events/ClientEventSchedule.test.tsx

lab_step page-title-cases - packages/web npx vitest run src/components/dashboard/__tests__/VenueSettings.test.tsx src/components/dashboard/__tests__/StuckWork.test.tsx src/components/dashboard/__tests__/ExecutiveAnalyticsView.test.tsx src/components/dashboard/__tests__/LoadoutsView.test.tsx
lab_note "the default branch's web sources (${BEFORE:0:9}) under the new cases: every step must fail"
lab_old "$BEFORE" $S/components/dashboard/DashboardLayout.tsx $S/components/dashboard/DashboardLayout.css
lab_step names-shell-before - packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.names.test.tsx
# The stage filters and the list rows' component (the file beside the stages whose name starts EnquiryL).
lab_old "$BEFORE" $S/components/dashboard/enquiries/EnquiryStages.tsx $S/components/dashboard/enquiries/EnquiryL*.tsx
lab_step names-enquiries-before - packages/web npx vitest run src/components/dashboard/__tests__/EnquiriesView.test.tsx -t "names each control by the words it shows"
lab_note "(the case of the 2,000-character message: its row's name holds no message, which the default branch's row reads out)"
lab_old "$BEFORE" $S/components/dashboard/pipeline/PipelineStages.tsx $S/components/dashboard/pipeline/PipelineL*.tsx
lab_step names-pipeline-before - packages/web npx vitest run src/components/dashboard/__tests__/PipelineDesk.test.tsx -t "names each control by the words it shows"
lab_old "$BEFORE" $S/components/dashboard/pricing/PricingDesk.tsx
lab_step names-pricing-before - packages/web npx vitest run src/components/dashboard/pricing/__tests__/PricingDesk.test.tsx -t "names each control by the words it shows"
lab_old "$BEFORE" $S/pages/diary/components/BoardGrid.tsx
lab_step names-timeline-before - packages/web npx vitest run src/pages/diary/components/__tests__/BoardGrid.test.tsx -t "names each block by the words on its face"
lab_old "$BEFORE" $S/components/dashboard/rota/RotaWeekTable.tsx
lab_step names-rota-before - packages/web npx vitest run src/components/dashboard/rota/__tests__/RotaView.test.tsx -t "names its day tabs"
lab_old "$BEFORE" $S/components/dashboard/DashboardLayout.tsx
lab_step header-keeps-clear-before - packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.keep-clear.test.tsx
lab_old "$BEFORE" $S/pages/diary/diary-board.css
lab_step welcome-window-before - packages/web npx vitest run src/pages/diary/__tests__/welcome-panel-window.test.tsx
lab_old "$BEFORE" $S/pages/diary/components/WelcomePanel.tsx
lab_step welcome-words-before - packages/web npx vitest run src/pages/diary/__tests__/welcome-panel-window.test.tsx -t "Tab go from the button"
lab_old "$BEFORE" $S/global.css
lab_step date-field-ring-before - packages/web npx vitest run src/__tests__/global-css-date-field-focus.test.ts
lab_old "$BEFORE" $S/pages/RoomsHomePage.tsx
lab_step rooms-rail-before - packages/web npx vitest run src/pages/__tests__/RoomsHomePage.test.tsx -t "rooms rail"
lab_old "$BEFORE" $S/components/dashboard/DashboardLayout.tsx
lab_step page-heading-before - packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.page-heading.test.tsx
lab_old "$BEFORE" $S/components/hallkeeper/HallkeeperWorkspace.tsx
lab_step setup-bar-before - packages/web npx vitest run src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx -t "setup progress"
lab_old "$BEFORE" $S/pages/RoomsHomePage.tsx $S/pages/fresh/fresh.css
lab_step rate-lists-before - packages/web npx vitest run src/pages/__tests__/RoomsHomePage.test.tsx -t "wedding rates"
lab_old "$BEFORE" $S/error-boundary.tsx
lab_step recovery-main-before - packages/web npx vitest run src/__tests__/error-boundary.test.tsx -t "recovery screen as a page"
lab_old "$BEFORE" $S/pages/diary/components/BoardOverview.tsx
lab_step diary-squares-before - packages/web npx vitest run src/pages/diary/components/__tests__/BoardOverview.test.tsx -t "room-and-day squares"
lab_old "$BEFORE" $S/pages/diary/components/BoardAgenda.tsx
lab_step agenda-days-before - packages/web npx vitest run src/pages/diary/components/__tests__/BoardAgenda.test.tsx -t "BoardAgenda's days"
lab_old "$BEFORE" $S/components/events/ClientEventSchedule.tsx
lab_step phase-headings-before - packages/web npx vitest run src/components/events/ClientEventSchedule.test.tsx -t "phases' headings"
lab_old "$BEFORE" $S/components/dashboard/inventory/InventoryStyle.css
lab_step filter-summary-before - packages/web npx vitest run src/components/dashboard/inventory/__tests__/InventoryPanel.test.tsx -t "filter's summary"

lab_note "one fault planted for each rule: every step must fail"
lab_step account-fault account-button-named-apart-from-its-words packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.names.test.tsx
lab_step stage-fault enquiry-stage-named-apart-from-its-count packages/web npx vitest run src/components/dashboard/__tests__/EnquiriesView.test.tsx -t "names each control by the words it shows"
lab_step block-fault narrow-diary-block-loses-its-title packages/web npx vitest run src/pages/diary/components/__tests__/BoardGrid.test.tsx -t "names each block by the words on its face"
lab_step header-fault header-height-never-kept-as-scroll-padding packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.keep-clear.test.tsx
lab_step welcome-fault whole-welcome-panel-scrolls packages/web npx vitest run src/pages/diary/__tests__/welcome-panel-window.test.tsx
lab_step date-field-fault date-fields-ringed-only-for-visible-focus packages/web npx vitest run src/__tests__/global-css-date-field-focus.test.ts
lab_step date-field-weight-fault date-field-ring-outweighs-a-form packages/web npx vitest run src/__tests__/global-css-date-field-focus.test.ts -t "weighs no more than"
lab_note "two faults planted by .audit-lab/plant-here.mjs inside the step (their files are found by folder and name): each step must fail on the case, never on the planting"
lab_step long-message-fault - . bash -c 'node .audit-lab/plant-here.mjs enquiry-row-reads-the-whole-message && cd packages/web && npx vitest run src/components/dashboard/__tests__/EnquiriesView.test.tsx -t "never by the client'\''s message"'
lab_step review-age-fault - . bash -c 'node .audit-lab/plant-here.mjs review-row-says-its-age-twice && cd packages/web && npx vitest run src/components/dashboard/__tests__/ReviewsView.test.tsx -t "lists layouts by stage"'
lab_step welcome-words-fault welcome-words-out-of-the-tab-order packages/web npx vitest run src/pages/diary/__tests__/welcome-panel-window.test.tsx -t "Tab go from the button"
lab_step rail-fault rooms-rail-out-of-the-tab-order packages/web npx vitest run src/pages/__tests__/RoomsHomePage.test.tsx -t "rooms rail"
lab_step heading-fault workspace-heading-never-drawn packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.page-heading.test.tsx
lab_step setup-bar-fault setup-bar-as-a-plain-block packages/web npx vitest run src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx -t "setup progress"
lab_step heading-twice-fault workspace-heading-said-again-under-a-view-heading packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.page-heading.test.tsx -t "already says the workspace"
lab_step heading-ink-fault workspace-heading-in-the-body-ink packages/web npx vitest run src/components/dashboard/__tests__/DashboardLayout.page-heading.test.tsx -t "its own ink and ground"
lab_step settings-title-fault settings-title-a-level-down packages/web npx vitest run src/components/dashboard/__tests__/VenueSettings.test.tsx -t "loads venue details"
lab_step agenda-description-fault agenda-description-tied-by-the-booking-id packages/web npx vitest run src/pages/diary/components/__tests__/BoardAgenda.test.tsx -t "says a viewing as a viewing"

lab_note "the repository's own browser cases that failed on the first run outside the dashboard's audit specs: every step exits 0 but the event-day screenshot (see the hand-back)"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-failed-elsewhere - . bash .audit-lab/browser-run.sh failed-elsewhere e2e/enquiries-list-paging.spec.ts e2e/keyboard-focus-performance.spec.ts e2e/operational-state-visual-performance.spec.ts e2e/pipeline-desk.spec.ts e2e/proposals-desk.spec.ts e2e/sspp-hardening.spec.ts e2e/staff-review.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/failed-elsewhere/outcomes.txt" | cut -c1-330)
