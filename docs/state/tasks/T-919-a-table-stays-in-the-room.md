# T-919: a table cannot be let go outside the room, the drag keeps it under the hand, and a refused save says which piece

- Status: in-progress. Local; not yet in review.
- Impact: 4. Effort: 2 days. Dependencies: none. Lands after #643 and #645, which touch the same files.
- Source: a real-browser run of two people planning in one Grand Hall layout for three minutes, 16 December 2026.
  One mouse drag carried a table from x = -2 to x = -11, past the west wall (the stored floor ends at x = -10.57).
  The API then refused every save of that page (422 PLACEMENT_OUT_OF_BOUNDS) until the table was back, and the
  banner said why but not which table.

## What a person gets

- **A piece stays under the hand.** The drag holds a piece at the height it was grabbed, where the press met it
  (a table by its top; a chair drawn by the instanced layer, whose pick box covers the whole chair, by its back), for
  a mouse, a pen and a finger, also where the press's ray never comes down to the floor (a screen's top from a
  standing eye, a table from the lowest orbit, a nameplate, a walk looking up). It measured the pointer on the floor
  instead, so a table grabbed by its top 0.74 m up ran h / (h - 0.74) times as far as the pointer for a camera h
  metres up: a third further at 3 m, more lower down.
- **A piece grabbed near or above the camera's height is carried calmly.** The plane a piece is held on is no
  higher than half the camera's height. Grabbed higher (a microphone stand's top, a screen's top, from a level view
  or a chosen eye height), it is held by the point on its own vertical at that height, which keeps its offset from
  the pointer on the screen, as a finger's lift keeps its raise. It then always follows the pointer below the
  horizon and never goes the wrong way: for a piece 4 m before a 1.7 m eye, about 1.6 m nearer for 100 px down, 8.5 m
  further for 100 px up, 0.6 m for 100 px sideways. Held at its own height instead, a 1.65 m grab under a 1.7 m eye
  ran 3.7 m for 100 px down and could not be pushed away, and a grab above the eye went away as the pointer came
  down, or did not move. A table top or a chair seat under a camera 1.6 m up or more is held exactly as grabbed.
  A turn or a resize pressed where the ray meets no floor starts its sweep where the pointer first comes down to it.
- **A piece stops at the room's edge and slides along it.** A drag, an arrow nudge, a position typed in the
  inspector, "Move it clear" of a door and a drag in the 2D plan stop a piece a millimetre inside the walls the planner
  draws, and the piece slides along them while the hand goes on. The millimetre is the save's: a save stores a
  position to the millimetre and its answer comes back rounded, and a piece stopped exactly on the wall's line, turned
  so its footprint was no round number, came back up to half a millimetre through it and was marked red (82 of 178
  turns of a trestle at the Grand Hall's end wall). A round piece (a round table, a poseur: what the catalogue makes
  round) does not turn at the walls, in the hand and in the red mark alike: a disc is the same at every angle, and
  its turned square had stood a 6 ft round turned 45 degrees 0.38 m off a wall. Letting go, the 1 m grid takes the piece only
  where that keeps it in the room (both ways, else one way, else neither): on master the grid could push a table
  flush against a wall half a metre through it, which is how the run's table came to stand at exactly -11.000.
- **A piece already outside** (a layout stored before its room's outline changed) follows the hand until it is back
  in the room; let go still outside, or cut off there (Esc, the window losing focus, the browser cancelling the
  pointer, a save that replaced the gesture), it is set back where it was taken up, with the line "Set back where it
  was. A piece cannot be set down outside the room's walls." A nudge or a typed position that would leave it outside
  does not move it, with "Not moved: it would still stand outside the room's walls."
- **A typed X or Z is never left standing in the field.** Past a wall, the piece goes to the wall, the field shows
  the number it now has, and the line says so, for example "Stopped at the room's wall: X is −9.652 m." Refused, the field shows
  the number it still has.
- **"Move it clear" counts a door kept clear only where the door's own check no longer finds the piece in it.** A
  slide the room's walls stop while the piece is still in front of the door is not made, and the line says why: "The
  room's walls stop a piece short of clearing the end door."
- **A turn that would swing a piece out of the room is not made** (a table turned with its chairs beside a wall),
  with "Not turned: a piece would stand outside the room's walls." A piece turned where it stands keeps its centre.
- **A refused save says which piece.** When a save is refused for a piece outside the room, the banner reads, for
  example, "Couldn't save — Table 3 stands outside the room's walls. Move it back inside to save; your changes are
  held in this tab until then." and offers Show, which selects the piece (the 3D selection and the inspector, and
  the 2D plan's selection). Retry is not offered for it: retrying sends the same refusal, and the change that brings
  the piece back saves. Once every piece stands inside again, before the next save has landed, it no longer says that
  anything stands outside: "Every piece stands inside the room's walls now. Your changes are held in this tab until
  they save: press Retry, or your next change will try again." Every other refused save ends the API's own sentence
  once (it read "floor plan.. Your").

## One rule

`packages/web/src/lib/room-edge.ts` holds it. Whether a save keeps a piece is the API's own function
(`placementInFloor` in `@omnitwin/types`, which the API's save check calls), on the outline the API judges (the
space's stored outline, as the page loaded it), with the API's tolerance (a millimetre). The banner names the pieces
by the same rule the API refuses them by (`placementsOutsideFloor` with `positionUnchanged`: a piece re-sent where
its last landed save left it is never refused).

For the eye, the hand also keeps a footprint on the floor the planner draws, a millimetre inside it
(`HAND_CLEARANCE`): the room store's floor (`useRoomDimensionsStore`), tested as `isWithinRoomBounds` tests it, so a
piece stopped at a wall is never marked as through it, also once its save's rounded answer comes back. Both take a
piece's footprint from `wallFootprint` (`lib/placement.ts`): its turned box, except that a round piece's does not
turn. The other judges that read `computeRotatedFootprint` are unchanged: the overlaps and the ghost's truth
(`placementBody`), the platform and wall snaps, the surface height, `checkCollision`, the automatic layouts
(`auto-fill`, `seat-shortfall`, `table-group`), the chair brush, the door spaces (`keep-doors-clear`,
`DoorClearSpaceLayer`), the edits (`placement-edit`), the alignment guides (`snap-guide`), the violation skin and the
just-placed check in the placement store; so a ghost or a wall snap still judges a turned round by its turned
square. A test holds every room the planner opens to drawing its floor inside its stored outline. The planner's floor stands inside the stored outline (the Grand Hall's walls are drawn at the
scan's 21.135 m, its row stores 21.14 m), so a piece whose footprint stands on the floor always saves. A piece
already through a wall when a move begins may move along it or out of it, never deeper.

## Near the camera's own height: the facts and the bound

- Cameras the planner allows. The orbit (`CameraRig`, `lib/camera-rig.ts`) looks from 0.1 rad off straight down to
  0.48 pi (3.6 degrees below level), from 1.5 m to max(15 m, 1.6 times the room's largest side) from its target,
  which stands at 10% of the room's height in a landscape window (0.67 m in the Grand Hall) and 32% on a phone held
  upright (2.14 m): at least 0.76 m up in a window and 2.23 m on a phone with the target where it starts. A pan can
  carry the target from below the floor to above the ceiling, and nothing holds the camera above the floor. The
  modelled Grand Hall's stage allows a level view (`HallStage` LEVEL_POLAR, a hair past level). A chosen eye height
  is 1.18 m sitting, 1.65 m standing, or 0.7 to 2.2 m, above whatever it stands on; a walk is at about 1.62 m.
- Pieces a press can meet high up. The catalogue's tallest are the projector screen, the room divider and the
  television (1.8 m), the microphone stand (1.6 m), the bar counter (1.21 m), the lectern (1.15 m), the poseur tables
  (1.05 m); a chair's back is 0.88 to 0.95 m. A press meets a piece's pick box 2.5 cm above it, so 1.825 m for the
  tallest, 2.225 m on a 0.4 m platform. Only a piece outside the catalogue can be resized, up to four times.
- A null. The press ray always meets the plane at the point it grabbed. During a drag a frame whose ray misses the
  plane is skipped and the piece stays where it was; above the eye every pointer position below the horizon misses
  it. On master the floor misses above the horizon in the same way, and a press above the horizon left no offset, so
  the piece's centre jumped to the floor under the pointer. The mouse's press kept that check, so a press whose ray
  never met the floor still dropped its hold; it is gone, and the press and the finger's lift now both hold whatever
  their own plane meets.
- The bound, chosen from a table of travel per 100 px (`HOLD_SHARE_OF_CAMERA_HEIGHT` in `lib/furniture-drag.ts`):
  half the camera's height keeps every table top and chair seat exact under any camera 1.6 m up or more, and three
  fifths made the eye-level grab worse when pushed away (19.8 m against 8.5 m for 100 px up at 1.7 m). Lowering the
  plane under the pointer itself, without holding the piece by its own vertical, made it far worse: the press ray
  meets the lower plane far behind the piece, and the same 1.65 m grab ran 62 m, the wrong way, past the camera.

- Behind the eye. Looking level or down (every orbit view: its polar limit keeps the camera above its target), the
  point below the one grabbed stands further in front of the eye than the point grabbed. Looking up, it can stand
  beside the eye or behind it: the planner's walk looks up as far as 73 degrees in the Grand Hall (InteriorCamera,
  `maxPitchUpFor`), and its left button carries pieces. Where the point below would stand less than half as far in
  front of the eye as the point grabbed, or where the camera is at or below the floor, the piece is held at the
  height it was grabbed, exactly, as before this bound.
- The camera moving during a drag (the wheel's zoom, a pan by the keys, a walk's keys, a glide still running, a
  resize or a turned phone). Every version places the piece from the camera and the pointer at each move of the
  pointer, so the piece takes the new view at the next move. A piece held at its own height then has its grabbed
  point under the pointer again; one held by the point below keeps that point's offset from the pointer in screen
  pixels, as a finger's lift keeps its raise, so after a zoom the grabbed point is off the pointer by what the zoom
  did to that offset. A camera brought down below the held plane leaves the piece where it is until it is above it
  again: with the plane at most half the camera's height when the piece was taken up, that takes a fall of half the
  camera's height, where before this bound a fall to the grab's own height did it. The canvas's place on the page is
  read at the press, as before, so a resize during a drag reads the pointer against the old place until the next
  press, and the offset, in pixels, is then off by the resize too. No glide at the edge of the view was found in this
  tree.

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
nothing changed here. The 2D plan builds its edge from the loaded space (`spaceRoomEdge` in `lib/room-edge.ts`),
which has no radiator cases: whichever of T-860 and this lands second adds them there, in that one function, or the
2D plan lets a table onto a case.

## Checked

Nothing yet. The cases and the lab are written; they have not been run.

- `components/__tests__/SelectionSystem.room-edge.test.tsx`: the grabbed point under the pointer over generated
  camera heights, grab heights and pieces, for a mouse, a pen and a finger; a microphone stand and a screen grabbed
  just under and above a sitting, a standing and a 1.7 m eye, carried as if held at half the camera's height, never
  still, never the wrong way, by a mouse and a finger; a table with and without its chairs carried past each wall of
  the Grand Hall at a low and a high camera; a piece stored outside set back when let go, and when its carry is cut
  off by the window losing focus or the pointer cancelled, and carried back in; a camera looking up at a tall piece
  close by.
- `lib/__tests__/room-edge-keys.test.tsx`: generated arrow nudges in all four Trades Hall rooms; typed positions, a
  second one past the wall the piece already stands against, and one refused; a turn that would swing a chair out;
  a door's "Move it clear" the walls stop short, and its line; a trestle turned 1 to 89 degrees nudged to a wall and
  rounded as a save stores it; a 6 ft round turned 0, 15, 45 and 60 degrees at a wall.
- `__tests__/blueprint-room-edge.test.tsx`: a table dragged in the 2D plan past the west wall stops against it and
  slides along it.
- `__tests__/save-error-toast-outside-room.test.tsx`: over generated layouts the banner names exactly the pieces the
  API's rule refuses, and Show selects them; the words; once the piece is back inside; one full stop.
- `data/__tests__/drawn-floor-inside-stored.test.ts`: every room the planner opens draws its floor inside its stored
  outline. It holds on master too, by design.
- To be checked: the cases on hosted runners, on this change and on master's sources (where each must fail); one
  planted fault per rule; the web and API typechecks; the web package's whole lint; the planner's browser specs; and
  in Chromium on the live stack, a table dragged by its top past each wall at a low and a high camera, let go, saved;
  a projector screen grabbed near its top from a standing eye's height, carried toward the person.

## Open

- Whether the hand should stop a piece at the walls (as built, a millimetre inside them) or only where its centre reaches the stored
  outline (the API's own line, half a table further) is the owner's call. Stopping flush matches the planner's own
  "outside the room" mark and the wall snap.
- The words of the new lines and of the banner are plain defaults for the owner.

## Limits

- A wheel zoom, a resize or a turned phone during a drag: every hold places the piece afresh from the new camera at
  the next move of the pointer; the held point's screen offset adds little (a 1.5 m dolly with the pointer still
  moved a lectern 1.50 m held either way). The canvas's place on the page is read at the press, in every version
  since before this change, so a resize during a drag reads the pointer against the old place until the next press.
- A ghost from the catalogue, a paste and the wall snap still judge a turned round by its turned square; a piece the
  wall snap sets exactly flush can still come back half a millimetre through the wall after its save. Only the hand
  stops a millimetre inside.
- Not done, by the owner's direction of 19 December 2026 (a newer planner is to replace these screens):
  - the banner names a table's chairs one by one ("Table 3, a chair at Table 3, ...") and does not cap a long list;
  - Show selects the piece and does not bring it into view: a piece behind a wall stays out of sight;
  - the newer look's save line (the Slate) still says only "The last save did not reach Venviewer." for this refusal;
  - a nudge into a wall that moves nothing says nothing, to a screen reader either;
  - the generated cases of an ordinary piece held by the point below it (a table or a chair under a sitting eye or
    the lowest orbit) are not added: under a 1.18 m eye a table's grabbed point ends 26 to 28 px off the pointer for
    100 px of travel, a chair's about 54 px, calm and never the wrong way.
