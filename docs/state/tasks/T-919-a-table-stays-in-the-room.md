# T-919: a table cannot be let go outside the room, the drag keeps it under the hand, and a refused save says which piece

- Status: in review, pull request #688 (open, ready). The first review of its head 4c2486455 did not pass it and asked
  for one push; this record includes that push (its answers are under Review). Merged: no. Deployed: no.
- Impact: 4. Effort: 2 days. Dependencies: none. #645 is in the default branch and merged into this branch. #643
  changes the editor store, which this change does not touch. #586 changes `BlueprintPage.tsx` too: whichever lands
  second carries the rule into the other.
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
  turns of a trestle at the Grand Hall's end wall). Letting go, the 1 m grid takes the piece only
  where that keeps it in the room (both ways, else one way, else neither): on master the grid could push a table
  flush against a wall half a metre through it, which is how the run's table came to stand at exactly -11.000.
- **A piece already outside** (a layout stored before its room's outline changed) follows the hand until it is back
  in the room; let go still outside, or cut off there (Esc, the window losing focus, the browser cancelling the
  pointer), it is set back where it was taken up, with the line "Set back where it was. A piece cannot be set down
  outside the room's walls." A nudge or a typed position that would leave it outside does not move it, with "Not
  moved: it would still stand outside the room's walls."
- **A carry closed because the plan was replaced writes nothing.** The set-back belongs to the plan the carry began
  on. Where the plan is replaced under the hand (another plan loaded after a conflict, Ctrl+Z) or a history preview
  holds the layout still, the gesture is closed with nothing set back and nothing said. Set back first, it wrote the
  old scene into the placement store; the scene's bridge carries that to the editor at once, so the old scene landed
  over the new plan, marked unsaved, and the next save could send it.
- **A typed X or Z is never left standing in the field.** Past a wall, the piece goes to the wall, the field shows
  the number it now has, and the line says so, for example "Stopped at the room's wall: X is −9.652 m." Refused, the field shows
  the number it still has.
- **"Move it clear" counts a door kept clear only where the door's own check no longer finds the piece in it.** A
  slide the room's walls stop while the piece is still in front of the door is judged before it is made and is not
  made, leaving the layout untouched, and the line says why: "The
  room's walls stop a piece short of clearing the end door."
- **A turn that would swing a piece out of the room is not made** (a table turned with its chairs beside a wall),
  with "Not turned: a piece would stand outside the room's walls." A piece turned where it stands keeps its centre.
- **The + and - keys and the chair dialog do not set a chair where a save would refuse it.** The chairs are set round
  the table afresh, so one can come to stand past a wall beside which the table was set: a 6 ft round with one chair,
  stopped at the Grand Hall's west wall, takes its third chair about 0.17 m past the stored outline (by arithmetic on
  the catalogue's sizes), and the next save is refused, the refusal this change sets out to end. Such a change is not
  made and says why: "Seats not changed: a chair would stand outside the room's walls." The rule is a turn's: a chair
  new to the layout, or one that moves, is judged on its centre by the save's own function; a chair that stays where
  it stands is not judged. Where several tables are re-seated at once, one whose chairs a wall refuses is left as it
  is while the others change. A chair's footprint can still cross a wall the planner draws, made and marked as before,
  as with a turn.
- **A refused save says which piece.** When a save is refused for a piece outside the room, the banner reads, for
  example, "Couldn't save — Table 3 stands outside the room's walls. Move it back inside to save; your changes are
  held in this tab until then." and offers Show, which selects the piece (the 3D selection and the inspector, and
  the 2D plan's selection). Retry is not offered for it: retrying sends the same refusal, and the change that brings
  the piece back saves. Once the pieces a save would have refused are back inside, before the next save has landed,
  it no longer says that anything stands outside: "The next save can go: every piece it would have refused is back
  inside the room's walls. Your changes are held in this tab until they save: press Retry, or your next change will
  try again." It says that the next save can go, and no more: a piece stored outside and left where it is stored is not
  judged by a save, so it can still stand outside while the next save goes. Every other refused save ends the API's own
  sentence once (it read "floor plan.. Your").

## One rule

`packages/web/src/lib/room-edge.ts` holds it. Whether a save keeps a piece is the API's own function
(`placementInFloor` in `@omnitwin/types`, which the API's save check calls), on the outline the API judges (the
space's stored outline, as the page loaded it), with the API's tolerance (a millimetre). The banner names the pieces
by the same rule the API refuses them by (`placementsOutsideFloor` with `positionUnchanged`: a piece re-sent where
its last landed save left it is never refused).

For the eye, the hand also keeps a footprint on the floor the planner draws, a millimetre inside it
(`HAND_CLEARANCE`): the room store's floor (`useRoomDimensionsStore`), tested as `isWithinRoomBounds` tests it, so a
piece stopped at a wall is never marked as through it, also once its save's rounded answer comes back. Both take a
piece's footprint as every other judge of the planner does, and as the API's layout validator does: its turned box
(`computeRotatedFootprint`). A test holds every room the planner opens to drawing its floor inside its stored
outline. The planner's floor stands inside the stored outline (the Grand Hall's walls are drawn at the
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
  did to that offset. A camera that stood above the held plane when the piece was taken up, and is brought down to the
  plane or below it (a wheel zoom in the lowest orbit takes it to about 0.76 m, below a poseur table held at 1.075 m)
  leaves the piece where it is until it is above the plane again: a drag frame is skipped while it is not. Without
  that, the pointer's ray meets the plane only above the horizon, and moving the pointer down sent the piece away.
  With the plane at most half the camera's height when the piece was taken up, it takes a fall of half the camera's
  height, where before this bound a fall to the grab's own height did it. A piece taken up from a camera already at or
  below its plane (looking up at a tall piece close by, the case above) is held where it was grabbed and follows the
  pointer, as it did, since there the pointer is above the horizon from the first move. The canvas's place on the page is
  read at the press, as before, so a resize during a drag reads the pointer against the old place until the next
  press, and the offset, in pixels, is then off by the resize too. No glide at the edge of the view was found in this
  tree.

## What a move asks of the edge, and what it costs

A move (a pointer frame, a nudge, a typed position) asks the edge's rule about a piece at each place the move and its
slides try. The move's slides stay inside the move's box, so a piece is left out of the asking when no place in that
box can matter to it: its footprint, swept across the box (the footprint grown by the move's half-lengths about the
move's middle), stands wholly on the floor, and the box its centre crosses stands wholly inside the stored outline
(`clearOfMove` in `lib/room-edge.ts`; the first version grew each footprint by the move's whole length on every side,
so a set carried west was asked about the pieces in the east too). Each piece is asked once, whether a save keeps it
where it stands, and no more; a place the move tries is asked once. A set carried past a wall asks about the pieces it
can bring to a wall at every place it tries: the move's length over five-centimetre strides, and 24 halvings for each
of up to five marches (the diagonal, and the two orders of the slide). So the cost of a move is the pieces near the
walls it is carried toward, times those places; a 200-piece set whose pieces stand far from them costs what the near
ones cost.

A case holds the counts exactly (`lib/__tests__/room-edge-set.test.ts`): 200 chairs in the Grand Hall carried 3 m west,
the 170 chairs from 6.9 m west of the middle eastward add exactly one question each. The time per move is not
asserted. A lab probe times it for 200 chairs in the Saloon (a shaped room) and in the Grand Hall, with the hand far
past the wall, before and after this change, and prints the median, the 95th percentile and the slowest, with the
cloud the runner is on. It was not run on the machine this was written on.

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

On 4c2486455 (this branch with the default branch 7b07ca035 merged in), on hosted runners; the description's Proof has the
figures, and the release lead read the runs raw: the web and API typechecks, the web lint (0 errors) and the tooling
tests passed; the whole web unit suite passed in its two halves (9,580 and 9,363 cases); the 43 new cases of that head
passed four times and failed on the default branch's sources, by what they assert (20, 10, 4 and 1 of the four files
that run there); each of 22 planted faults failed the case named for it; the repository's own browser cases that
carry, nudge, turn, place or pick a piece passed (68 of 71, the 3 skipped being the specs' own); and ten cases in
Chromium on a live stack passed here and failed on the default branch: a table carried by its top past each wall at a
low and a high camera, let go and saved, 0.0 mm through every wall, a projector screen from a standing eye, and the
refused save's banner.

On this push, nothing has run yet: its cases, faults and probe are written, and the lane runs them on the head. Each
case below is written to fail on 4c2486455, by what it asserts, and to pass with the repair; the run is what shows it:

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
  rounded as a save stores it.
- `__tests__/blueprint-room-edge.test.tsx`: a table dragged in the 2D plan past the west wall stops against it and
  slides along it.
- `__tests__/save-error-toast-outside-room.test.tsx`: over generated layouts the banner names exactly the pieces the
  API's rule refuses, and Show selects them; the words; once the piece is back inside; one full stop.
- `data/__tests__/drawn-floor-inside-stored.test.ts`: every room the planner opens draws its floor inside its stored
  outline. It holds on master too, by design.
- This push's cases:
  - `components/__tests__/SelectionSystem.plan-replaced.test.tsx`: a piece stored outside, carried further out, with the
    scene's bridge mounted; the plan then replaced by a reload (the new plan stands as loaded, nothing marked unsaved,
    nothing said), by Ctrl+Z (the undone plan stands, nothing said), and by a history preview (nothing moved, nothing
    said);
  - `lib/__tests__/room-edge-keys.test.tsx`, the + and - keys and the chair dialog beside a wall: a 6 ft round with one
    chair walked to the Grand Hall's west wall takes a second chair, is refused a third with the line, takes one fewer,
    and, taken from the wall, takes two more; the dialog asked for three changes nothing and says why;
  - `__tests__/save-error-toast-outside-room.test.tsx`: the new words once the piece is back inside, and a layout with
    a piece stored outside and not moved, which the line must not call inside;
  - `components/__tests__/SelectionSystem.room-edge.test.tsx`: a poseur table taken up from 3 m up, the camera brought
    to 0.76 m mid-carry (the table stays), then back to 3 m (it follows again);
  - `lib/__tests__/room-edge-set.test.ts`: 200 chairs carried 3 m west past the Grand Hall's wall stop a millimetre
    inside it with every chair in the room, and the questions asked of the API's rule for the whole set are those for
    its 30 western chairs plus one for each of the other 170.
- A lab probe (not a case) times one pointer move for 200 chairs carried past a wall in the Saloon and in the Grand
  Hall, before and after, and says which cloud the runner is on.
- To be checked, on this head: the cases on hosted runners, three times, on the pushed head's sources and on the default
  branch's (where each must fail); one planted fault per rule; the web and API typechecks; the web package's whole
  lint; the planner's browser specs; and the ten live cases in Chromium.

## Review

The first review of 4c2486455: no blocker, one major and seven minor; six answers asked for, two recommended.

1. A carry closed by a replaced plan wrote the old scene over the new one: it writes nothing now (above).
2. The + and - keys and the chair dialog put a chair past the wall: held now, with a line (above).
3. "Every piece stands inside the room's walls now" could be untrue: the words say the next save can go (above).
4. A camera brought below the held plane reversed the carry: the piece stays (above).
5. The edge's cost on a large set: the asking is cut to the pieces a move can bring near a wall, and no place is asked
   twice; the words are true; the time per move is read from the probe, not from here (above).
6. This record was stale: brought up to date.

Recommended, not done, and named under Limits: the depth a piece may keep through a wall holds per piece and not per
wall; a move is judged where it lands and not along its path.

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
- A round table turned with its chairs stops short of a wall by what its turned square needs (up to 0.38 m for a 6 ft
  round turned 45 degrees), as the planner's red mark and the API's layout validator both judge it; judging rounds as
  discs in every judge is a change of its own.
- A piece the wall snap sets exactly flush can still come back half a millimetre through the wall after its save:
  only the hand stops a millimetre inside.
- A piece already through a wall when a move begins may move along it or out of it, never deeper, and "never deeper"
  holds per piece, not per wall: a trestle turned through the north wall can be carried about 0.38 m into the west wall
  before it is stopped. No save is refused, and the piece is marked as any piece through a wall is.
- A move is judged where it lands, not along its path. A chair can pass through the Saloon's thin pier between two
  alcoves in one frame, and a 1 m nudge does the same; the place it lands is valid, so its save is kept. Sweeping the
  path of every move, a large set's included, is a change of its own, and the edge's cost is the reason to measure it
  first.
- Where several tables are re-seated at once, one table kept for a held note and one stopped by a wall say only the
  note's line.
- "Move it clear" made part of the way, where the walls stop a slide after it has cleared a door, can leave the piece
  overlapping another, marked as any overlap is.
- Not done, by the owner's direction of 19 December 2026 (a newer planner is to replace these screens):
  - the banner names a table's chairs one by one ("Table 3, a chair at Table 3, ...") and does not cap a long list;
  - Show selects the piece and does not bring it into view: a piece behind a wall stays out of sight;
  - the newer look's save line (the Slate) still says only "The last save did not reach Venviewer." for this refusal;
  - a nudge into a wall that moves nothing says nothing, to a screen reader either;
  - the generated cases of an ordinary piece held by the point below it (a table or a chair under a sitting eye or
    the lowest orbit) are not added: under a 1.18 m eye a table's grabbed point ends 26 to 28 px off the pointer for
    100 px of travel, a chair's about 54 px, calm and never the wrong way.
