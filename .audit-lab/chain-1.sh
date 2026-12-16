#!/usr/bin/env bash
# What the last commits touch: the deck's case (once, then three times over) and the suites beside the Draw
# tools and the deck, on the candidate (every step exits 0); then the deck's case on the pushed head's deck
# (must fail on the old words).
set -u
. .audit-lab/lib.sh
PUSHED=59e662f6fc7612f9e91044945ffa5db29b3f5ba5
S=packages/web/src
D=src/components/editor/__tests__/PlannerCommandDeck.test.tsx

lab_note "the candidate: every step exits 0"
lab_step deck-cases - packages/web npx vitest run $D
lab_step deck-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $D || exit 1; done"
lab_step cases-beside-the-draw-tools - packages/web npx vitest run src/components/editor/__tests__/VerticalToolbox.test.tsx src/components/editor/__tests__/VerticalToolbox.account.test.tsx src/components/editor/__tests__/VerticalToolbox.walls-without-alt.test.tsx src/components/editor/__tests__/MobilePlannerChrome.test.tsx src/components/editor/__tests__/MobileLensSheetFlow.test.tsx src/__tests__/held-note-layout-changes.test.tsx src/components/__tests__/MarkupPersistence.test.tsx src/stores/__tests__/markup-store.test.ts src/__tests__/App.test.tsx

lab_note "the pushed head's deck (${PUSHED:0:9}): its case fails on the old words"
lab_old "$PUSHED" $S/components/editor/PlannerCommandDeck.tsx
lab_step deck-words-before - packages/web npx vitest run $D -t "words for the drawing"
