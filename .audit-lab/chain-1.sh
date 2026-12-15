#!/usr/bin/env bash
# The web side of the change: the counting test and its cases, the live client's, live document's and editor
# store's live suites, and three planted faults, each caught by the case named for it.
set -u
. .audit-lab/lib.sh
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
lab_note "the change: every step exits 0"
lab_step requests-on-the-change - packages/web npx vitest run --reporter=verbose "$COUNT"
lab_step live-client-and-document - packages/web npx vitest run --reporter=verbose src/lib/layout-live/__tests__/live-client.test.ts src/lib/layout-live/__tests__/live-document.test.ts
lab_step editor-store-live - packages/web npx vitest run --reporter=verbose src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts
lab_note "each fault must fail the case named for it"
lab_step fault-copy-kept-although-later copy-kept-although-a-later-revision-was-announced packages/web npx vitest run --reporter=verbose "$COUNT" -t "removed and put back"
lab_step fault-every-busy-copy-dropped every-busy-copy-dropped packages/web npx vitest run --reporter=verbose "$COUNT" -t "answered during the next drag"
lab_step fault-read-during-own-save a-read-sent-during-the-own-save packages/web npx vitest run --reporter=verbose "$COUNT" -t "its own save announced before the answer"
