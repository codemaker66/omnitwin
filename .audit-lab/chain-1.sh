#!/usr/bin/env bash
# Eight steps of the ribbon's lane whose planted faults had to be fitted to its last repair: each must exit 1.
set -u
. .audit-lab/lib.sh
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
lab_step fault-held-bar-takes-a-move held-bar-takes-a-move packages/web npx vitest run $CASES -t "asked before the bar was held"
lab_step fault-failed-move-bar-to-the-calendar failed-move-puts-the-bar-on-the-calendar-span packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a second move refused before the calendar"
lab_step fault-undo-outlives-the-move undo-offer-outlives-a-move-of-its-booking packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "Undo and its notice go"
lab_step fault-calendar-landing-reads-again calendar-landing-after-own-move-reads-again packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taken after the bar"
lab_step last-fault-provisional-outlives provisional-sentence-outlives-a-confirmation packages/web npx vitest run $CASES -t "stays provisional. goes once a colleague confirms"
lab_step last-fault-sentence-outlives-place undo-offer-outlives-a-move-of-its-booking packages/web npx vitest run $CASES -t "goes once a colleague moves the confirmed booking elsewhere"
lab_step last-fault-held-drop-silent held-drop-says-nothing packages/web npx vitest run $CASES -t "a bar dropped while it is held for the wider search"
lab_step last-fault-read-since-long refusal-after-a-read-says-it-keeps-its-time packages/web npx vitest run $CASES -t "refused after a calendar read has landed since it went out"
