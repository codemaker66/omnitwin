#!/usr/bin/env bash
# The new cases and the suites beside them: the three files of the save clash's reload, with a new plan started after
# the newer version could not be read; the leaving suite, with a failed read held over work this device cannot keep,
# and the page suites that open another layout over such work; then each planted fault, run against the case named
# for it.
set -u
. .audit-lab/lib.sh
S=src/stores/__tests__
P=src/__tests__
lab_note "the change: every step here exits 0"
lab_step reload-after-a-clash - packages/web npx vitest run $P/editor-store.test.ts $P/EditorPage.load-failure.test.tsx $P/EditorPage.load-failure-bridge.test.tsx
lab_step leaving-and-another-layout - packages/web npx vitest run $S/editor-store-leaving.test.ts $P/EditorPage.startup-requests.test.tsx $P/EditorPage.arrival-curtain.test.tsx $P/EditorPage.address-hold.test.tsx $P/EditorPage.room-switch.test.tsx $P/EditorPage.sign-in-claim.test.tsx src/components/editor/__tests__/PlannerLeavingNotes.test.tsx src/components/planner-chrome/__tests__/slate-leaving.test.tsx
lab_note "planted faults: each step must fail, on the case named"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run "$2" -t "$3"; }
caught kept-work-said-to-save-when-opened-under-a-question $P/EditorPage.load-failure-bridge.test.tsx "then starts a new plan with no request to the old one"
caught a-failed-read-not-held-over-work-that-cannot-be-kept $S/editor-store-leaving.test.ts "holds as well when the layout asked for cannot be read"
