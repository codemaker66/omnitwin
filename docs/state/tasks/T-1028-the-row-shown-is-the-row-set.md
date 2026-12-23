# T-1028: the row of chairs shown is the row set, and a slanted row is not crossed out

- Status: in review.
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

No saved layout is changed. The red cross is worked out from the layout each time it is drawn, so a slanted row that
somebody made before loses it.

## Proof

PROOF

## Open

- The room's walls are still asked by the upright box. In a room that is one rectangle that is exact; along a slanted or
  stepped wall a slanted piece can be called through the wall a little too soon.
- The small lines that help a piece line up with its neighbours, and a door's clear space, still use the upright box.
- The check the server keeps with a frozen layout is its own rule and changes with T-926.
