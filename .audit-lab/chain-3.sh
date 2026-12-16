#!/usr/bin/env bash
# Another layout asked for over work this device can neither save nor keep, and the person's choice to go without it.
# The named cases of the store's hold, the page, the slate and today's chrome; today's rule put back and the faults a
# named step must see, three of them for the choice each run over every new case so that only its own fails; a
# reader's case under its fault; then the repository's own browser cases of work surviving, held notes and a guest's
# entry.
set -u
. .audit-lab/lib.sh
S=src
LEAVING=$S/stores/__tests__/editor-store-leaving.test.ts
PAGE=$S/__tests__/EditorPage.address-hold.test.tsx
SLATE=$S/components/planner-chrome/__tests__/slate-leaving.test.tsx
NOTES=$S/components/editor/__tests__/PlannerLeavingNotes.test.tsx
NEW_CASES="$S/stores/__tests__/editor-store-conflict-choice.test.ts $S/stores/__tests__/editor-store-kept-copies.test.ts $LEAVING
 $SLATE $S/lib/__tests__/slate-save-state.test.ts
 $S/__tests__/save-error-toast-timeline.test.tsx $S/stores/__tests__/editor-store-history.test.ts"
READER=$S/stores/__tests__/zz-lab-never-discard-reader.test.ts
lab_step address-held-named - packages/web npx vitest run $LEAVING $PAGE $SLATE $NOTES $S/__tests__/EditorPage.room-switch.test.tsx $S/__tests__/EditorPage.save-notice.test.tsx
lab_note "today's rule put back, and three faults: each named step must fail"
lab_step load-goes-on-named a-load-goes-on-over-work-it-cannot-keep packages/web npx vitest run $LEAVING
lab_step address-not-put-back-named the-held-address-is-not-put-back packages/web npx vitest run $PAGE
lab_step choice-forgets-named the-choice-forgets-where-the-person-was-going packages/web npx vitest run $SLATE $NOTES
lab_step slate-switch-unapproved-named the-slates-own-switch-does-not-approve packages/web npx vitest run $SLATE
lab_note "the choice to go without the work: each fault over every new case, and only its own case fails"
lab_step choice-looked-for-after-the-read the-choice-is-looked-for-after-the-read packages/web npx vitest run $NEW_CASES
lab_step choice-outlives-its-layout a-choice-outlives-the-layout-it-was-for packages/web npx vitest run $NEW_CASES
lab_step room-switch-leaves-a-choice the-slates-room-switch-leaves-its-choice-standing packages/web npx vitest run $NEW_CASES
lab_probe never-discard-reader.test.ts "packages/web/$READER"
lab_step reader-slow-read-under-the-fault the-choice-is-looked-for-after-the-read packages/web npx vitest run "$READER" -t "after a slow read"
lab_note "the repository's own browser cases of work surviving, held notes and a guest's entry: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/planner-work-survives.spec.ts e2e/planner-held-notes.spec.ts e2e/planner-guest-entry.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)
