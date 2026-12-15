#!/usr/bin/env bash
# The branch merged with the default branch, the planner's side: the contract file, the sender's and the store's
# files, every other web test file the change touches, and the two faults the note scenario must catch.
set -u
. .audit-lab/lib.sh
CONTRACT=src/__tests__/action-log-contract.test.tsx
lab_step contract - packages/web npx vitest run "$CONTRACT"
lab_step contract-with-clearing-a-note-does-nothing clearing-a-note-does-nothing packages/web npx vitest run "$CONTRACT" -t "writes a piece"
lab_step contract-with-replace-hands-its-note-to-another-member replace-hands-its-note-to-another-member packages/web npx vitest run "$CONTRACT" -t "writes a piece"
FILES="$(tr '\n' ' ' < .audit-lab/changed-web-tests.txt)"
lab_note "every web test file this change touches: $(printf '%s' "$FILES" | wc -w) files"
lab_step changed-web-tests - packages/web npx vitest run $FILES
lab_step editor-page-files - packages/web npx vitest run src/__tests__/EditorPage.arrival-curtain.test.tsx src/__tests__/EditorPage.startup-requests.test.tsx src/stores/__tests__/editor-store-leaving.test.ts
