# T-1028: the row of chairs shown is the row set, and a slanted row is not crossed out

- Status: live since 23 December 2026 (#764).
- Impact: 4. Effort: half a day. Dependencies: T-1027, which put slanted rows under the pointer.
- Source: seen on the live planner on 23 December 2026, while T-1027 was looked at there. Both faults are older.

## What a person met

1. **Another row than the one shown.** In the Grand Hall a drag showed twelve chairs, three rows of four, and letting go
   set four. The row that was shown ran between the two points of the pointer; the row that was set first took both
   points to the 1 m grid. Over 200,000 made-up drags of 0.8 to 5.8 m, another number of chairs was set than shown in
   61 of 100. A drag of just under a metre could show two chairs and set none. Rooms whose walls are not one rectangle
   already had one answer for both (T-760).
2. **A tidy row crossed out in red.** Chairs side by side at 30 degrees, 15 cm apart, each carried the red cross of a
   piece that stands in another. The planner compared the upright boxes round the pieces, and a slanted chair's box is
   larger than the chair.

## What has changed

- `chairBrushInRoom` in `packages/web/src/stores/placement-store.ts` is the one answer, in every room, for the row the
  drag shows and the row it sets: the ends on the grid while the grid is on, no chair through a wall of a room that
  carries its own floor, none in a door's clear space. A door's space is now left empty in the row shown too, not only
  in the row set. A drag the grid makes one chair of shows that one chair, and sets it.
- `placementBodiesOverlap` in `packages/web/src/lib/placement.ts` asks the upright boxes first and, where a piece stands
  at a slant, the pieces themselves. At every quarter turn it says what it always said. A round is the same whichever
  way it is turned.
- What the held piece says when it will not fit, and the small push that sets it down clear, measure a slanted piece the
  same way (`placementIntrusion`). Before, a chair a few centimetres into a slanted table could be told a far larger
  figure and refused instead of moved clear.

The preview used to work the row out by itself wherever the shared answer was "none", which was every room with one
rectangle for a floor. `chairBrushInRoom` always answers, in every room and with the grid on or off, and its type has no
"none", so that second way could no longer be reached and is gone from `PlacementGhost.tsx`.

No saved layout is changed. The red cross is worked out from the layout each time it is drawn, so a slanted row that
somebody made before loses it.

## Proof

On hosted Linux runners, on this change as it stood on master 270033cb5:

- **Failing first.** 29 new cases: on the code before, 26 fail, 19 of them for the two faults themselves and 7 only because
  they call what did not exist yet. All 29 pass on this change. One of them makes 20,000 pairs of
  chairs and trestle tables, turned any way, and compares the verdict with the floor each pair really shares, worked out
  in the test from the pieces' corners: the old code is wrong 2,469 times, the new never.
- **In a browser.** `planner-turned-pieces.spec.ts` drags a row of turned chairs in the Grand Hall, compares the chairs
  that stand with the row that was shown, and finds no red cross in the room. It fails on the code before, and passes five
  times in five (12 to 13 s).
- **Under load.** Ten runs of the 29 cases beside three busy processes: none fails.
- **Planted faults.** Ten, one decision of the change turned at a time: each is caught by a case.
- **Beside it.** Lint, both type checks, 36 browser cases of the planner on a phone, a tablet and a desktop, and the 387
  test files that reach what changed. Two of those 8,552 cases failed, and each held the old answer as a record:
  - `PlacementGhost.chair-brush-floor.test.tsx` said that ten chairs were shown and nine set. It now holds the nine for
    both.
  - `grand-hall-placement-baseline.test.ts` holds 1,275 verdicts for a held piece. Nine are different, all for a chair
    beside the slanted chairs of a round. At four of them a chair that touches nothing was pushed aside; at five the
    refusal is right and its depth was up to 4 cm too large. All nine were checked against the corners of the pieces,
    worked out apart from the planner's code, and only those nine figures were changed. The walls, the fills, the tables and
    everything else that test holds are the same to the last digit.
- **Looked at** before and after, on a desktop and a phone: a slanted row of six chairs and a slanted table with two chairs
  lose their red crosses, and two chairs that do stand in each other keep theirs. At the phone's opening view no cross
  is in sight either way.

Not run here: the graphics check on a real card, which the pull request runs.

## Open

- The room's walls are still asked by the upright box. In a room that is one rectangle that is exact; along a slanted or
  stepped wall a slanted piece can be called through the wall a little too soon.
- The small lines that help a piece line up with its neighbours, and a door's clear space, still use the upright box.
- The check the server keeps with a frozen layout is its own rule and changes with T-926.
- #243, set aside for now, meets this change in the imports of `PlacementGhost.tsx`: it changes the line below the one for
  `chairBrushInRoom`. Nothing else of the two overlaps there.
