#!/usr/bin/env bash
# The new cases on the default branch's sources (the files named taken as they were there): every step must fail, on
# the case named, but the guards, which hold there too. Then the cases of this change on the head before it (the files it
# repairs taken as that head had them): every step must fail but the end walls', whose exit is reported. Then one fault
# planted for each rule: every step must fail, but the two of the settling rule alone, whose exits are not judged.
# Then the cases of the push after the second review on the head before it, and one fault planted for each of its rules.
set -u
. .audit-lab/lib.sh
BEFORE=35aaf10c1d4becc1a99c110358b6d5a36b733d07
PUSHED=74b184668399a2d98dec1053624b357ab20b9b3a
LAST=070a834fab89a4f40b6e8c099fb319a9a287e611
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
lab_step older-show-leaves-late-before - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "stays on it, with its say over a press on the room, when an older Assembly leaves after the newer went on"
lab_old "$BEFORE" $S/components/SelectionSystem.tsx
lab_step finger-on-the-table-before - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx
lab_old "$BEFORE" $S/floor/assembly/show.ts $S/floor/assembly/GrandAssembly.tsx
lab_step save-during-the-show-before - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "a save that lands while the show plays"
lab_old "$BEFORE" $S/floor/assembly/show.ts
lab_step save-answer-same-layout-before - packages/web npx vitest run src/floor/assembly/__tests__/show.test.ts -t "tells a save's answer"

lab_note "the head before this change (the files it repairs taken as that head had them) under the cases of this change: a finger moved on the room; the show's file that will not load; the plan's settling tail; an older show leaving late while it holds the request. Every step must fail, on the case named. The end walls' step runs the catalogue sweep: it fails only if a piece let out went more than a millimetre into an end wall there; an exit 0 would say none did, so that stop is held by reading only, and is reported"
lab_old "$PUSHED" $S/floor/assembly/GrandAssembly.tsx
lab_step finger-moves-before-this-change - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx
lab_old "$PUSHED" $S/components/editor/PlannerScene.tsx
lab_step show-file-reload-before-this-change - packages/web npx vitest run src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx -t "reloads nothing when the file will not load"
lab_old "$PUSHED" $S/floor/assembly/accio.ts
lab_step no-settling-tail-before-this-change - packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "flies no settling tail while it plans"
lab_old "$PUSHED" $S/floor/assembly/accio.ts
lab_step tail-only-where-compared-before-this-change - packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "flies a settling tail only where"
lab_old "$PUSHED" $S/floor/assembly/accio.ts
lab_step end-walls-before-this-change - packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "comes to rest within its clip"
lab_old "$PUSHED" $S/floor/assembly/GrandAssembly.tsx $S/floor/assembly/recall.ts
lab_step older-show-late-and-holding-before-this-change - packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "leaves alone all that the newer Assembly holds"

lab_note "the head before this push (070a834fa), the show's file taken as it was there, under the cases of this push: a mouse pressed on the Skip and dragged onto the room; a mouse pressed on the chrome beside the room and dragged onto it after the show has ended; a mouse pressed on the Skip whose release the page never saw. Each must fail: the planner starts a box selection from the last press it heard, or its canvas hears the move. The last step is the guard that the Skip still answers its own press and lift: it holds there too and exits 0"
lab_old "$LAST" $S/floor/assembly/GrandAssembly.tsx
lab_step skip-drag-before-this-push - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the Skip and dragged onto the room from the planner"
lab_old "$LAST" $S/floor/assembly/GrandAssembly.tsx
lab_step chrome-drag-before-this-push - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the planner's chrome beside the room"
lab_old "$LAST" $S/floor/assembly/GrandAssembly.tsx
lab_step skip-unseen-release-before-this-push - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the Skip again once it moves with no button down"
lab_old "$LAST" $S/floor/assembly/GrandAssembly.tsx
lab_step skip-answers-guard-before-this-push - packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "still answers the Skip's own press and lift"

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

lab_note "one fault planted for each rule of this change, each on the case named: a finger moves reaching the planner, and a mouse released out of sight staying the show's; the show's file loaded as other code is; the settling tail flown for every flight (both plan cases); a piece let out stopped at the window wall only; a show ending while its pieces are centimetres short (the sweep's last frame in motion); an older show leaving late giving back what the newer holds. Every step must fail"
lab_step finger-moves-fault finger-moves-reach-the-planner packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx
lab_step mouse-released-out-of-sight-fault mouse-released-out-of-sight-stays-the-shows packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "hears a mouse's moves again once it moves with no button down"
lab_step show-file-optional-fault show-file-loaded-without-the-optional-guard packages/web npx vitest run src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx -t "reloads nothing when the file will not load"
lab_step tail-every-flight-fault-none-let-out settling-tail-flown-for-every-flight packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "flies no settling tail while it plans"
lab_step tail-every-flight-fault-let-out settling-tail-flown-for-every-flight packages/web npx vitest run src/floor/assembly/__tests__/accio.test.ts -t "flies a settling tail only where"
lab_step end-walls-fault let-out-pieces-stopped-only-at-the-window-wall packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "comes to rest within its clip"
lab_step last-frame-fault show-ends-while-its-pieces-are-centimetres-short packages/web npx vitest run src/floor/assembly/__tests__/accio-every-piece.test.ts -t "comes to rest within its clip"
lab_step older-show-late-fault older-show-leaving-late-gives-back-what-the-newer-holds packages/web npx vitest run src/floor/assembly/__tests__/GrandAssembly.test.tsx -t "leaves alone all that the newer Assembly holds"

lab_note "one fault planted for each rule of this push, each on the case named: a mouse pressed off the room and dragged onto it let through to the planner; all its moves kept, even over the chrome it was pressed on; its lift on the room heard by the planner; its release out of sight never ending the hold on its moves; its lift anywhere and the click after it kept from the Skip as a press on the room is. Every step must fail"
lab_step elsewhere-moves-fault moves-of-a-pointer-from-elsewhere-reach-the-planner packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the Skip and dragged onto the room from the planner"
lab_step elsewhere-moves-everywhere-fault moves-of-a-pointer-from-elsewhere-kept-wherever-they-are packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the planner's chrome beside the room"
lab_step elsewhere-lift-fault lift-of-a-pointer-from-elsewhere-reaches-the-planner packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the Skip and dragged onto the room from the planner"
lab_step elsewhere-released-out-of-sight-fault mouse-from-elsewhere-released-out-of-sight-stays-kept packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "pressed on the Skip again once it moves with no button down"
lab_step skip-click-kept-fault skip-press-taken-as-a-press-on-the-room packages/web npx vitest run src/components/__tests__/SelectionSystem.assembly.test.tsx -t "still answers the Skip's own press and lift"
