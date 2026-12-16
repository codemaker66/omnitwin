# T-919: a table cannot be let go outside the room, the drag keeps it under the hand, and a refused save says which piece

- Status: in-progress. Local; not yet in review.
- Impact: 4. Effort: 2 days. Dependencies: none. Lands after #643 and #645, which touch the same files.
- Source: a real-browser run of two people planning in one Grand Hall layout for three minutes, 16 December 2026.
  One mouse drag carried a table from x = -2 to x = -11, past the west wall (the stored floor ends at x = -10.57).
  The API then refused every save of that page (422 PLACEMENT_OUT_OF_BOUNDS) until the table was back, and the
  banner said why but not which table.

## What a person gets

- **A piece stays under the hand.** The drag holds a piece at the height it was grabbed, where the press met it
  (a table by its top, a chair by its seat), for a mouse, a pen and a finger. It measured the pointer on the floor
  instead, so a table grabbed by its top 0.74 m up ran h / (h - 0.74) times as far as the pointer for a camera h
  metres up: a third further at 3 m, more lower down.
- **A piece stops at the room's edge and slides along it.** A drag, an arrow nudge, a position typed in the
  inspector, "Move it clear" of a door and a drag in the 2D plan stop a piece flush against the walls the planner
  draws, and the piece slides along them while the hand goes on. Letting go, the 1 m grid takes the piece only
  where that keeps it in the room (both ways, else one way, else neither): on master the grid could push a table
  flush against a wall half a metre through it, which is how the run's table came to stand at exactly -11.000.
- **A piece already outside** (a layout stored before its room's outline changed) follows the hand until it is back
  in the room; let go still outside, it is set back where it was taken up, with the line "Set back where it was.
  A piece cannot be set down outside the room's walls." A nudge or a typed position that would leave it outside
  does not move it, with "Not moved: it would still stand outside the room's walls."
- **A turn that would swing a piece out of the room is not made** (a table turned with its chairs beside a wall),
  with "Not turned: a piece would stand outside the room's walls." A piece turned where it stands keeps its centre.
- **A refused save says which piece.** When a save is refused for a piece outside the room, the banner reads, for
  example, "Couldn't save — Table 3 stands outside the room's walls. Move it back inside to save; your changes are
  held in this tab until then." and offers Show, which selects the piece (the 3D selection and the inspector, and
  the 2D plan's selection). Retry is not offered for it: retrying sends the same refusal, and the change that brings
  the piece back saves. Every other refused save ends the API's own sentence once (it read "floor plan.. Your").

## One rule

`packages/web/src/lib/room-edge.ts` holds it. Whether a save keeps a piece is the API's own function
(`placementInFloor` in `@omnitwin/types`, which the API's save check calls), on the outline the API judges (the
space's stored outline, as the page loaded it), with the API's tolerance (a millimetre). The banner names the pieces
by the same rule the API refuses them by (`placementsOutsideFloor` with `positionUnchanged`: a piece re-sent where
its last landed save left it is never refused).

For the eye, the hand also keeps a footprint on the floor the planner draws: the room store's floor
(`useRoomDimensionsStore`), tested exactly as `isWithinRoomBounds` tests it, so a piece stopped at a wall is never
marked as through it. The planner's floor stands inside the stored outline (the Grand Hall's walls are drawn at the
scan's 21.135 m, its row stores 21.14 m), so a piece whose footprint stands on the floor always saves. A piece
already through a wall when a move begins may move along it or out of it, never deeper.

## What it does not do

- The API is unchanged: what it stores and what it refuses are as they were. No migration.
- Turning a single piece where it stands, the rotate and scale tools, and a catalogue swap to a larger piece keep a
  piece's centre, so its save is kept; such a piece's footprint can still cross a wall, and is marked as before.
- A turn of a table with its chairs that keeps every centre in the room but puts a chair's footprint through a wall
  is made, and marked, as before.
- Undo and redo bring back layouts the page held; a layout that held a piece outside (stored before its room's
  outline changed, moved in, then undone) can still be refused, and the banner then names it.
- A colleague's live change arrives as a layout the API has stored, so it saves.
- Lay out, the seat shortfall, the chair brush, paste, duplicate and a card's set are judged by their own rules,
  which keep a footprint on the floor (the ghost's truth and the automatic layouts); they are not changed.
- A drag in the 2D plan of a piece already outside follows the pointer and is not set back.

## Where a standing floor would meet it

T-860 (the Grand Hall's radiator cases stop furniture, local and unpushed) puts the floor the cases leave into the
room store's dimensions (`roomOnStandingFloor` in `usePlannerRoomDimensions`). The edge rule reads its floor from
there (`currentRoomEdge` in `stores/placement-store.ts`), so with T-860 the hand stops at a case as at a wall, with
nothing changed here. The 2D plan builds its edge from the loaded space (`spaceRoomEdge`), which would take the
standing floor in that one function.

## Checked

Nothing yet. The cases and the lab are written; they have not been run.

- `components/__tests__/SelectionSystem.room-edge.test.tsx`: the grabbed point under the pointer over generated
  camera heights, grab heights and pieces, for a mouse, a pen and a finger; a table with and without its chairs
  carried past each wall of the Grand Hall at a low and a high camera; a piece stored outside set back, and carried
  back in.
- `lib/__tests__/room-edge-keys.test.tsx`: generated arrow nudges in all four Trades Hall rooms; typed positions;
  a turn that would swing a chair out.
- `__tests__/save-error-toast-outside-room.test.tsx`: over generated layouts the banner names exactly the pieces the
  API's rule refuses, and Show selects them; the words; one full stop.
- To be checked: the cases on hosted runners, on this change and on master's sources (where each must fail); one
  planted fault per rule; the web and API typechecks; the web package's whole lint; the planner's browser specs; and
  in Chromium on the live stack, a table dragged by its top past each wall at a low and a high camera, let go, saved.

## Open

- Whether the hand should stop a piece flush at the walls (as built) or only where its centre reaches the stored
  outline (the API's own line, half a table further) is the owner's call. Stopping flush matches the planner's own
  "outside the room" mark and the wall snap.
- The words of the three new lines and of the banner are plain defaults for the owner.
