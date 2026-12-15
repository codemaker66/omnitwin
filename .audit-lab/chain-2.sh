#!/usr/bin/env bash
# The editor store beside the history's sender: its action-log, live, leaving and sign-out suites, the same cases on
# the code before, a planted fault for each thing a person leaving ends, and then every web test that loads the editor
# store or the sign-in store.
set -u
. .audit-lab/lib.sh
BEFORE=ec5614608e5e99ece8aacd47d55ee7a91a506412
EDITOR=src/stores/__tests__/editor-store-action-log.test.ts
lab_step editor-action-log - packages/web npx vitest run "$EDITOR"
lab_step editor-suites - packages/web npx vitest run src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-leaving.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts src/components/editor/__tests__/editor-bridge-autosave.test.ts src/components/dashboard/__tests__/DashboardLayout.test.tsx src/__tests__/EditorPage.startup-requests.test.tsx
lab_note "the new and changed cases on the code before: failures are expected here"
lab_old "$BEFORE" packages/web/src/stores/action-log-sync.ts packages/web/src/stores/action-log-store.ts packages/web/src/stores/editor-store.ts
lab_step editor-action-log-before - packages/web npx vitest run "$EDITOR"
lab_note "planted faults: each step must fail in the case it names"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run "$EDITOR" -t "$2"; }
caught other-tab-sign-out-keeps-the-record "when another tab signs them out"
caught next-person-keeps-the-record "when someone else signs in on this page"
caught a-person-gone-leaves-a-try-waiting "when another tab signs them out"
caught a-person-gone-leaves-entries-aside "when another tab signs them out"
caught changed-role-lets-the-record-go "but not when another tab signs someone else out"
FILES=$(git grep -l -E "stores/editor-store|\./editor-store|auth-store|action-log" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that load the editor store, the sign-in store or the action log: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-tests-round-the-stores - packages/web npx vitest run $FILES
