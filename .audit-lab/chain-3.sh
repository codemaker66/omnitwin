#!/usr/bin/env bash
# The web cases, four ways: on the candidate (every step exits 0); on the default branch's sources, the files
# named taken as they were there (each step says whether it must fail or pass); on the sources of the heads pushed
# before the newest cases, the files changed since taken as they were there (every step must fail); and on the
# candidate with one fault planted for each rule (every step must fail).
set -u
. .audit-lab/lib.sh
BEFORE=ec1b59432d9f5eff9593c1ccc6c695fb2064daec
PUSHED=e375f931cc1ae652f075ea4cdd85d037b7ea95c1
LAST=5225328e59696df0da1fef651076622adf250d20
MASTER=b9bc66f521f717429507fbd819280717ee0181ef
S=packages/web/src
SHEET=src/components/editor/__tests__/VerticalToolbox.sheet-event.test.tsx
ROUTE=src/components/auth/__tests__/SetupSheetRoute.test.tsx
CONTEXT=src/components/hallkeeper/__tests__/useHallkeeperContext.test.tsx
OPS=src/components/editor/cockpit/__tests__/OpsLensPanel.test.tsx
BRIEF=src/__tests__/EventArchitectPage.test.tsx
CLAIM=src/__tests__/EditorPage.claim-retry.test.tsx
GATE=src/hooks/__tests__/use-planner-draft-claim.gate.test.tsx
CANCELLED=src/components/hallkeeper/__tests__/HallkeeperWorkspace.cancelled-event.test.tsx
PAGE=src/pages/__tests__/HallkeeperPage.test.tsx
QUEUE=src/pages/__tests__/HallkeeperPage.offline-queue.test.tsx
SCOPE=src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx
NEW="$SHEET $ROUTE $CONTEXT $OPS $BRIEF $CLAIM $GATE $CANCELLED $PAGE $QUEUE $SCOPE"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step beside-the-toolbox - packages/web npx vitest run src/components/editor/__tests__/VerticalToolbox
lab_step beside-the-sheet - packages/web npx vitest run src/pages/__tests__/HallkeeperPage src/components/hallkeeper/__tests__ src/pages/hallkeeper src/__tests__/EventDayOpsPage.test.tsx
lab_step beside-the-routes - packages/web npx vitest run src/components/auth/__tests__ src/lib/__tests__/role-capabilities.test.ts src/lib/__tests__/role-routing.test.ts src/__tests__/front-door-routes.test.tsx src/__tests__/bundle-splitting.test.ts src/__tests__/route-error-boundary.test.tsx src/__tests__/PlannerAuthBoundary.test.tsx src/__tests__/PlannerRoute.optional-start.test.tsx
lab_step beside-the-run-of-show - packages/web npx vitest run src/components/editor/cockpit/__tests__ src/hooks/__tests__/use-linked-event.test.tsx src/components/grand-hall/__tests__/HallOpeningHour.test.tsx
lab_step beside-the-claim - packages/web npx vitest run src/__tests__/EditorPage src/components/editor/__tests__/AuthModal src/__tests__/auth-activity.test.tsx src/stores/__tests__/editor-store-event-kind.test.ts src/__tests__/save-send-panel.test.ts
lab_step beside-the-brief - packages/web npx vitest run src/components/event-architect src/__tests__/EventArchitect

lab_note "the sheet's address on the default branch's router (${BEFORE:0:9}): it must exit 0, the same role table as now"
lab_old "$BEFORE" $S/router.tsx $S/lib/role-capabilities.ts
lab_step sheet-route-as-on-the-default-branch - packages/web npx vitest run $ROUTE

lab_note "the default branch's web sources (${BEFORE:0:9}) under the new cases: every step must fail"
lab_old "$BEFORE" $S/components/editor/VerticalToolbox.tsx
lab_step sheet-for-the-event-before - packages/web npx vitest run $SHEET -t "for the event the planner was opened for"
lab_old "$BEFORE" $S/components/editor/VerticalToolbox.tsx
lab_step sheet-offered-to-everyone-before - packages/web npx vitest run $SHEET -t "exactly when the sheet"
lab_old "$BEFORE" $S/components/hallkeeper/useHallkeeperContext.ts
lab_step planner-side-layout-alone-before - packages/web npx vitest run $CONTEXT -t "planner on the client"
lab_old "$BEFORE" $S/components/editor/cockpit/OpsLensPanel.tsx $S/hooks/use-linked-event.ts
lab_step pack-carries-its-event-before - packages/web npx vitest run $OPS -t "the event the planner was opened from"
lab_old "$BEFORE" $S/components/event-architect/EventBriefReader.tsx
lab_step brief-kept-before - packages/web npx vitest run $BRIEF -t "takes reading away|keeps the words"
lab_old "$BEFORE" $S/hooks/use-planner-draft-claim.ts $S/lib/planner-claim.ts $S/pages/EditorPage.tsx $S/components/editor/AuthModal.tsx
lab_step claim-said-and-tried-again-before - packages/web npx vitest run $CLAIM
lab_old "$BEFORE" $S/components/hallkeeper/useHallkeeperContext.ts $S/components/hallkeeper/KeepInView.tsx $S/components/hallkeeper/HallkeeperWorkspace.tsx
lab_step cancelled-event-sheet-before - packages/web npx vitest run $CANCELLED $CONTEXT -t "no longer going ahead|that is cancelled|that is lost"
lab_note "the head pushed before the newest cases (${PUSHED:0:9}): the files changed since taken as they were there, so only the newest cases can fail; every step must fail"
lab_old "$PUSHED" $S/components/hallkeeper/useHallkeeperContext.ts $S/components/hallkeeper/KeepInView.tsx $S/components/hallkeeper/HallkeeperWorkspace.tsx
lab_step cancelled-sheet-room-pushed-head - packages/web npx vitest run $CANCELLED $CONTEXT -t "keeps its room|keeps the layout's own room|where its time would be"
lab_old "$PUSHED" $S/components/editor/PlannerClaimNotice.tsx
lab_step claim-notice-pushed-head - packages/web npx vitest run $CLAIM
lab_old "$PUSHED" $S/components/editor/cockpit/OpsLensPanel.tsx
lab_step unread-status-pushed-head - packages/web npx vitest run $OPS -t "as a status"
lab_note "the head pushed before this push (${LAST:0:9}): the sheet page and the queue taken as they were there, so only this push's cases can fail; every step must fail"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step recombine-last-head - packages/web npx vitest run $SCOPE -t "brings every sheet on a layout back to no event"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step second-event-last-head - packages/web npx vitest run $SCOPE -t "went to the only event going ahead back to no event"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step its-event-again-last-head - packages/web npx vitest run $SCOPE -t "says its checks count on the event it was opened for"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step two-moves-last-head - packages/web npx vitest run $SCOPE -t "says where all the earlier checks are after two moves"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step row-order-last-head - packages/web npx vitest run $SCOPE -t "never lets a tick queued before the server moved its ticks"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-none-last-head - packages/web npx vitest run $SCOPE -t "asks by none on every read"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-event-last-head - packages/web npx vitest run $SCOPE -t "asks by the event it was opened for on every read"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-one-move-last-head - packages/web npx vitest run $SCOPE -t "when one of two events is cancelled"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-rebooked-last-head - packages/web npx vitest run $SCOPE -t "only event, cancelled, is booked again"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-own-tick-last-head - packages/web npx vitest run $SCOPE -t "says so at once when its own tick lands"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-cancelled-event-last-head - packages/web npx vitest run $SCOPE -t "kept with an event, when the event it was opened for is cancelled"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-left-the-layout-last-head - packages/web npx vitest run $SCOPE -t "never says an event is no longer going ahead"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-by-address-page-last-head - packages/web npx vitest run $PAGE -t "asks by its own address, not by the event the server keeps its ticks in"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step follow-words-while-linking-last-head - packages/web npx vitest run $QUEUE -t "follows an answer about another event"
lab_old "$LAST" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step whole-scope-file-last-head - packages/web npx vitest run $SCOPE
lab_note "the default branch's sources now (${MASTER:0:9}), the files taken as they are there: this push's cases must fail, each step"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step recombine-master - packages/web npx vitest run $SCOPE -t "brings every sheet on a layout back to no event"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step second-event-master - packages/web npx vitest run $SCOPE -t "went to the only event going ahead back to no event"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step its-event-again-master - packages/web npx vitest run $SCOPE -t "says its checks count on the event it was opened for"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step two-moves-master - packages/web npx vitest run $SCOPE -t "says where all the earlier checks are after two moves"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step row-order-master - packages/web npx vitest run $SCOPE -t "never lets a tick queued before the server moved its ticks"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-none-master - packages/web npx vitest run $SCOPE -t "asks by none on every read"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-event-master - packages/web npx vitest run $SCOPE -t "asks by the event it was opened for on every read"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-one-move-master - packages/web npx vitest run $SCOPE -t "when one of two events is cancelled"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-rebooked-master - packages/web npx vitest run $SCOPE -t "only event, cancelled, is booked again"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-own-tick-master - packages/web npx vitest run $SCOPE -t "says so at once when its own tick lands"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-cancelled-event-master - packages/web npx vitest run $SCOPE -t "kept with an event, when the event it was opened for is cancelled"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step words-left-the-layout-master - packages/web npx vitest run $SCOPE -t "never says an event is no longer going ahead"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step asks-by-address-page-master - packages/web npx vitest run $PAGE -t "asks by its own address, not by the event the server keeps its ticks in"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step follow-words-while-linking-master - packages/web npx vitest run $QUEUE -t "follows an answer about another event"
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
lab_step whole-scope-file-master - packages/web npx vitest run $SCOPE
lab_old "$MASTER" $S/pages/HallkeeperPage.tsx
lab_step untied-words-master - packages/web npx vitest run $PAGE -t "says what is true when the event it was opened for"
lab_old "$MASTER" $S/hooks/use-planner-draft-claim.ts $S/lib/planner-claim.ts $S/pages/EditorPage.tsx $S/components/editor/AuthModal.tsx
lab_step claim-focus-by-itself-master - packages/web npx vitest run $CLAIM -t "asked again by itself"
lab_old "$MASTER" $S/components/editor/cockpit/OpsLensPanel.tsx $S/hooks/use-linked-event.ts
lab_step status-region-read-fails-master - packages/web npx vitest run $OPS -t "puts them into it when the read fails"
lab_old "$MASTER" $S/components/editor/cockpit/OpsLensPanel.tsx $S/hooks/use-linked-event.ts
lab_step status-region-read-times-out-master - packages/web npx vitest run $OPS -t "puts them into it when the read runs out of time"
lab_note "the claim hook as it was before its wait for the page (the change's own earlier head, as a probe): the gate cases must fail on their claim counts"
lab_probe claim-hook-before-the-gate.ts $S/hooks/use-planner-draft-claim.ts
lab_step try-again-waits-before - packages/web npx vitest run $GATE

lab_note "one fault planted for each rule: every step must fail"
lab_step sheet-event-fault sheet-opened-without-the-event packages/web npx vitest run $SHEET -t "for the event the planner was opened for"
lab_step offered-to-all-fault sheet-offered-to-everyone packages/web npx vitest run $SHEET -t "exactly when the sheet"
lab_step hidden-from-guests-fault sheet-hidden-from-guests packages/web npx vitest run $SHEET -t "to a guest"
lab_step route-admits-client-fault sheet-route-admits-the-client packages/web npx vitest run $ROUTE -t "refuses client"
lab_step planner-side-context-fault planner-side-sheet-asks-for-the-event packages/web npx vitest run $CONTEXT -t "planner on the client"
lab_step floor-context-fault floor-sheet-drops-the-event packages/web npx vitest run $CONTEXT -t "verified event membership"
lab_step recorded-link-fault recorded-link-asked-again packages/web npx vitest run $OPS -t "already linked to"
lab_step read-held-fault compile-while-the-event-is-read packages/web npx vitest run $OPS -t "holds Compile while the event"
lab_step unread-said-fault unread-event-said-nowhere packages/web npx vitest run $OPS -t "could not read|cannot be read"
lab_step read-again-fault event-read-not-asked-again packages/web npx vitest run $OPS -t "reads it again on request"
lab_step missing-link-fault missing-link-pressed-again packages/web npx vitest run $OPS -t "compiler finds no link"
lab_step held-for-good-fault event-read-held-for-good packages/web npx vitest run $OPS -t "never answers"
lab_step brief-fault brief-words-hidden-when-reading-is-gone packages/web npx vitest run $BRIEF -t "takes reading away|keeps the words"
lab_step claim-said-fault failed-claim-kept-quiet packages/web npx vitest run $CLAIM -t "Try again adds it"
lab_step alert-fault claim-failure-not-announced packages/web npx vitest run $CLAIM -t "Try again adds it"
lab_step line-back-fault line-back-not-heard packages/web npx vitest run $CLAIM -t "connection comes back"
lab_step shown-again-fault page-shown-again-not-heard packages/web npx vitest run $CLAIM -t "page is shown again"
lab_step one-claim-fault two-claims-at-once packages/web npx vitest run $CLAIM -t "asks once at a time"
lab_step landed-claim-fault landed-claim-not-recognised packages/web npx vitest run $CLAIM -t "claim that landed"
lab_step other-account-fault another-accounts-plan-taken-as-theirs packages/web npx vitest run $CLAIM -t "another account claimed"
lab_step other-account-retry-fault other-account-offered-try-again packages/web npx vitest run $CLAIM -t "another account claimed"
lab_step owner-check-fault owner-check-failure-taken-as-refusal packages/web npx vitest run $CLAIM -t "fails in passing"
lab_step refusal-fault refusal-asked-again packages/web npx vitest run $CLAIM -t "refusal again only"
lab_step signed-out-fault claim-asked-for-a-signed-out-person packages/web npx vitest run $CLAIM -t "signed out since"
lab_step other-layout-fault claim-asked-for-another-layout packages/web npx vitest run $CLAIM -t "another layout is open"
lab_step save-wait-fault retry-goes-during-a-save packages/web npx vitest run $GATE -t "save is in flight"
lab_step page-gate-fault try-again-past-the-page-gate packages/web npx vitest run $GATE -t "gate is shut"
lab_step waiting-goes-fault waiting-claim-never-goes packages/web npx vitest run $GATE -t "gate is shut|save is in flight"
lab_step page-gate-on-the-page-fault try-again-past-the-page-gate packages/web npx vitest run $CLAIM -t "read again"
lab_step pack-note-fault pack-note-goes-by-the-link packages/web npx vitest run $OPS -t "answer comes late"
lab_step curtain-fault claim-notice-under-the-curtain packages/web npx vitest run $CLAIM -t "under the arrival"
lab_step cancelled-sheet-fault cancelled-event-shown-as-planned packages/web npx vitest run $CANCELLED $CONTEXT -t "no longer going ahead|that is cancelled|that is lost"
lab_step cancelled-room-fault cancelled-event-sheet-loses-its-room packages/web npx vitest run $CANCELLED $CONTEXT -t "keeps its room|keeps the layout's own room"
lab_step cancelled-time-card-fault cancelled-time-card-says-not-in-the-diary packages/web npx vitest run $CANCELLED -t "where its time would be"
lab_step cancelled-said-fault cancelled-event-not-said-in-keep-in-view packages/web npx vitest run $CANCELLED -t "no longer going ahead"
lab_step put-away-fault put-away-hides-later-refusals packages/web npx vitest run $CLAIM -t "refusal that comes after a failure was put away"
lab_step focus-held-fault try-again-drops-focus-to-the-page packages/web npx vitest run $CLAIM -t "keeps focus with the notice while Try again asks"
lab_step focus-moved-fault failed-again-leaves-focus-off-try-again packages/web npx vitest run $CLAIM -t "keeps focus with the notice while Try again asks"
lab_step focus-back-fault focus-not-given-back packages/web npx vitest run $CLAIM -t "gives focus back to where the person was"
lab_step unread-status-fault unread-event-not-a-status packages/web npx vitest run $OPS -t "as a status"
lab_step untied-words-fault untied-words-ignore-the-event packages/web npx vitest run $PAGE -t "says what is true when the event it was opened for"
lab_step focus-held-by-itself-fault try-again-drops-focus-to-the-page packages/web npx vitest run $CLAIM -t "asked again by itself"
lab_step status-region-words-fault status-region-mounted-with-its-words packages/web npx vitest run $OPS -t "puts them into it when the read fails"
lab_step status-region-timeout-fault status-region-mounted-with-its-words packages/web npx vitest run $OPS -t "puts them into it when the read runs out of time"
lab_step status-region-button-fault retry-button-inside-the-status-region packages/web npx vitest run $OPS -t "puts them into it when the read fails"
lab_step moved-scope-dropped-fault moved-scope-dropped-in-silence packages/web npx vitest run $SCOPE -t "when one of two events is cancelled"
lab_step moved-scope-dropped-again-fault moved-scope-dropped-in-silence packages/web npx vitest run $SCOPE -t "only event, cancelled, is booked again"
lab_step moved-scope-dropped-while-linking-fault moved-scope-dropped-in-silence packages/web npx vitest run $QUEUE -t "follows an answer about another event"
lab_step moved-scope-not-said-fault moved-scope-not-said packages/web npx vitest run $SCOPE -t "when one of two events is cancelled"
lab_step own-tick-not-noticed-fault own-tick-landing-elsewhere-not-noticed packages/web npx vitest run $SCOPE -t "says so at once when its own tick lands"
lab_step waiting-ticks-fault waiting-ticks-judged-by-the-shown-scope packages/web npx vitest run $SCOPE -t "keeps a tick it had waiting to send as its own"
lab_step earlier-checks-fault earlier-checks-named-wrongly packages/web npx vitest run $SCOPE -t "kept with an event, when the event it was opened for is cancelled"
lab_step reads-by-learned-scope-fault reads-ask-by-the-learned-scope packages/web npx vitest run $SCOPE -t "brings every sheet on a layout back to no event"
lab_step reads-by-learned-scope-again-fault reads-ask-by-the-learned-scope packages/web npx vitest run $SCOPE -t "asks by none on every read"
lab_step reads-by-learned-scope-pinned-fault reads-ask-by-the-learned-scope packages/web npx vitest run $SCOPE -t "went to the only event going ahead back to no event"
lab_step writes-by-learned-scope-fault writes-ask-by-the-learned-scope packages/web npx vitest run $SCOPE -t "asks by none on every read"
lab_step writes-by-learned-scope-page-fault writes-ask-by-the-learned-scope packages/web npx vitest run $PAGE -t "asks by its own address, not by the event the server keeps its ticks in"
lab_step queued-by-learned-scope-fault queued-ticks-keep-the-learned-scope packages/web npx vitest run $SCOPE -t "asks by none on every read"
lab_step replays-by-learned-scope-fault replays-ask-by-the-learned-scope packages/web npx vitest run $SCOPE -t "asks by the event it was opened for on every read"
lab_step turns-by-learned-scope-fault turns-keyed-on-the-learned-scope packages/web npx vitest run $SCOPE -t "never lets a tick queued before the server moved its ticks"
lab_step follow-one-way-fault follow-never-goes-to-no-event packages/web npx vitest run $SCOPE -t "brings every sheet on a layout back to no event"
lab_step follow-one-way-again-fault follow-never-goes-to-no-event packages/web npx vitest run $SCOPE -t "went to the only event going ahead back to no event"
lab_step only-event-for-two-fault only-event-said-for-two packages/web npx vitest run $SCOPE -t "says its checks count on the event it was opened for"
lab_step no-longer-going-ahead-fault event-said-to-be-no-longer-going-ahead packages/web npx vitest run $SCOPE -t "never says an event is no longer going ahead"
lab_step last-scope-only-fault only-the-last-scope-named packages/web npx vitest run $SCOPE -t "says where all the earlier checks are after two moves"
