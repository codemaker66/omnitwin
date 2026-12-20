#!/usr/bin/env bash
# The new cases on the default branch's sources (the files named taken as they were there): every step must fail, on
# the case named, but the guards, which hold there too. Then one fault planted for each rule: every step must fail, but
# the two of the settling rule alone, whose exits are not judged.
set -u
. .audit-lab/lib.sh
BEFORE=ff4d8b1d526130a67fd7456c891ce19c26a653f5
S=packages/web/src

lab_note "the default branch's sources (${BEFORE:0:9}) under the new cases: every step must fail, but the guards"
lab_old "$BEFORE" $S/components/editor/PlannerScene.tsx
lab_step show-file-fails-before - packages/web npx vitest run src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx
lab_old "$BEFORE" $S/floor/assembly/accio.ts $S/floor/assembly/engine.ts
lab_step window-wall-piece-before - packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "plays a white 6 ft trestle|comes to rest within its clip"
lab_note "the guards: pieces that stand clear of the limit fly as before; they hold before the change too, and exit 0"
lab_old "$BEFORE" $S/floor/assembly/accio.ts $S/floor/assembly/engine.ts
lab_step look-guards-before - packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "keeps a piece that stands clear|leaves the 180-seat dinner"
lab_old "$BEFORE" $S/floor/assembly/GrandAssembly.tsx
lab_step emptied-floor-before - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "floor empties under it"
lab_old "$BEFORE" $S/floor/assembly/GrandAssembly.tsx $S/floor/assembly/recall.ts
lab_step older-show-leaves-late-before - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "the Grand Assembly on its stage"
lab_old "$BEFORE" $S/components/SelectionSystem.tsx
lab_step finger-on-the-table-before - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx
lab_old "$BEFORE" $S/floor/assembly/show.ts $S/floor/assembly/GrandAssembly.tsx
lab_step save-during-the-show-before - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "a save that lands while the show plays"
lab_old "$BEFORE" $S/floor/assembly/show.ts
lab_step save-answer-same-layout-before - packages/web npx vitest run src/floor/assembly/__tests__/show.test.ts -t "tells a save's answer"

lab_note "one fault planted for each rule: every step must fail"
lab_step file-fault-asks failed-show-file-still-asks-for-the-show packages/web npx vitest run src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx
lab_step file-fault-unheard failed-show-file-never-heard packages/web npx vitest run src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx
lab_step limit-fault-held reveal-limit-held-beside-the-wall packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "plays a white 6 ft trestle|comes to rest within its clip"
lab_step limit-fault-way-out reveal-limit-lifted-only-on-the-way-out packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "once it is let go|comes to rest within its clip"
lab_step limit-fault-every-piece reveal-limit-lifted-for-every-piece packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "keeps a piece that stands clear"
lab_step limit-fault-first-shortfall limited-from-the-first-shortfall packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "within REST.scale of its size"
lab_note "the plaster fault: it must fail where a piece let out of the limit would otherwise go more than a millimetre into the window wall as it comes down; its log's 'wall depths for' lines give how far"
lab_step plaster-fault plaster-not-kept-clear packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "comes to rest within its clip"
lab_step emptied-floor-fault emptied-floor-holds-for-good packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "floor empties under it"
lab_step touch-fault-arbiter touch-arbiter-takes-the-shows-press packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx
lab_step touch-fault-press-not-taken press-that-ends-the-show-not-taken packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "show.? hearing it before"
lab_step touch-fault-room-not-told show-room-not-told packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "selection.? hearing it before"
lab_note "the planned flights of pieces let out of the limit: the window-wall pass-through case must fail if the plan sees them only as points, if its search for a clear start stops short, if they come down aslant as every round does, or if they swing with no piece followed while it settles; the stored-in-wall case must fail if the clearance is measured from the wall's face"
lab_step plan-fault-dots let-out-pieces-planned-as-dots packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_step search-fault search-for-a-clear-start-stops-short packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_step aslant-fault let-out-pieces-come-down-aslant packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_step swing-fault let-out-pieces-swing-into-settling-neighbours packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_note "the settling rule alone, the swing kept off: no piece followed at its place while it settles, then only the pieces already planned; neither exit is judged: an exit 1 shows the rule at work in those layouts, and an exit 0 says that pieces coming straight down are clear of one another there without it, so the rule is held by reading only"
lab_step hold-fault settling-hold-off packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_step one-way-fault settling-held-one-way packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "where pieces let out of the window's limit stand by the window wall"
lab_step stored-in-wall-fault stored-in-wall-pushed-out packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "stored partly in the window wall"
lab_step stage-fault-older-leaves older-show-takes-the-stage-away packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "the Grand Assembly on its stage"
lab_step save-fault-renames save-renames-not-followed packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "goes on to its end, drawing each piece"
lab_step save-fault-kept-places saved-places-taken-as-moves packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx src/floor/assembly/__tests__/show.test.ts -t "goes on to its end, drawing each piece|tells a save's answer"
lab_step save-fault-old-ids show-drawn-under-old-ids packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx src/floor/assembly/__tests__/show.test.ts -t "goes on to its end, drawing each piece|goes on under the ids"
lab_step save-fault-nudge finest-nudge-taken-as-no-change packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx src/floor/assembly/__tests__/show.test.ts -t "finest nudge|tells a save's answer"
lab_step save-fault-order rows-in-another-order-taken-as-a-change packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx src/floor/assembly/__tests__/show.test.ts -t "goes on to its end, drawing each piece|tells a save's answer"
