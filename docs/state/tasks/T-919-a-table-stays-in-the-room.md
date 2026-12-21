# T-919: a table cannot be let go outside the room, the drag keeps it under the hand, and a refused save says which piece

- Status: in review, pull request #688 (open, ready, scoped to the GPU gate). The reviews of its heads 4c2486455,
  e56444421 and 84fc69358 did not pass it; each asked for one push, and this record includes all three (their answers
  are under Review). Merged: no. Deployed: no.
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
- **Every key that edits the selection closes a carry in the hand first, the + and - keys and Ctrl V included.** The
  arrows, R, Delete, C and the group keys always did; the seat keys and the paste key did not. Their edit starts a new
  undo step, which made the carry's gesture stale, and the next move of the pointer then closed it without the
  set-back: a piece stored outside, carried to a new place outside, stayed there and the next save was refused. Now
  every key that edits goes through one function (`closingTheCarryFirst` in `lib/planner-keymap.ts`) that closes the
  carry before the edit, and a piece standing where a save refuses it goes back where it was taken up before the key's
  change is made. The set-back's line stays with the key's own: the planner says one line at a time, so where closing
  the carry said "Set back where it was. A piece cannot be set down outside the room's walls." and the key's edit then
  says something of its own, the one line says both, for example, for the + key at a table whose seats the wall leaves
  as they were: "Set back where it was. A piece cannot be set down outside the room's walls. Seats not changed at
  Table 4: a chair would stand outside the room's walls." An edit that says nothing leaves the set-back's line as it
  was. The one carry that still ends outside without a set-back is not a key's, and is by design: a save whose answer
  cannot be matched to the pieces sent lands during it (see Limits). That is so with T-981; before it, Redo pressed
  during a carry was another (below). A plan replaced under the hand (an Undo or Redo that applies a step, a reload) is
  the bullet above: the new plan stands as loaded. Undo and Redo end a carry only where a step is applied. Pressed with
  nothing to apply, as Redo is during a carry (the carry's own change has taken the future away), or with the step
  refused for a held note, they change nothing: the carry goes on and ends as any carry does, with the set-back. Undo
  with nothing to undo is the same in the store; the page, where the carry's own first move is in the history by the
  time a key can be pressed, is unlikely to reach it (inferred, not run).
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
  made, and the line names the tables left as they were and, where other tables did change, which: "Seats not changed
  at Table 4: a chair would stand outside the room's walls." or, with two tables selected, one at the wall and one
  free, "Seats changed at Table 7. Seats not changed at Table 4: a chair would stand outside the room's walls." Tables
  are named as the planner names a piece anywhere ("Table 4", "Tables 3 and 9", "a table"). It read "Seats not
  changed" for every selection with a table stopped by a wall, even where other tables changed, and named none. A table
  the store has no more chairs for is refused with the store's own words alone ("Pink Chair: 40 in store, this needs
  48"), as on the default branch; where a wall held another table in the same press, the seats line for the walls was
  posted last and took that line's place, and the shortage was lost. The one line now says all of it, the tables that
  changed, the ones the walls held and the ones the stock held with the store's words for the chair: "Seats changed at
  Table 7. Seats not changed at Table 4: a chair would stand outside the room's walls. Seats not changed at Table 9.
  Pink Chair: 5 in store, this needs 6." Tables the stock held for the same words are named together, and where no wall
  holds a table the store's words stand alone, as they did. A table is held for the first reason the loop meets, the
  walls before the stock, so a table is named once, for the walls where both would hold it. The
  rule is a turn's: a chair new to the layout, or one that moves, is judged on its centre by the save's own function;
  a chair that stays where it stands is not judged. Where several tables are re-seated at once, one whose chairs a
  wall refuses is left as it is while the others change. A chair's footprint can still cross a wall the planner
  draws, made and marked as before,
  as with a turn.
- **A refused save says which piece.** When a save is refused for a piece outside the room, the banner reads, for
  example, "Couldn't save — Table 3 stands outside the room's walls. Move it back inside to save; your changes are
  held in this tab until then." and offers Show, which selects the piece (the 3D selection and the inspector, and
  the 2D plan's selection). Retry is not offered for it: retrying sends the same refusal, and the change that brings
  the piece back saves. Once the pieces a save would have refused are back inside, before the next save has landed,
  it no longer says that anything stands outside: "The next save can go: no piece would be refused now for standing
  outside the room's walls. Your changes are held in this tab until they save: press Retry, or your next change will
  try again." It says that the next save can go and that no piece would be refused, and no more. It said that every
  piece it would have refused "is back inside the room's walls", which is untrue where a piece stored outside was
  dragged in the 2D plan to another place outside and then undone (it is back where it is stored, still outside), or
  where a piece stored outside was left where it is stored: a save does not judge a piece re-sent where it is
  stored, so either can still stand outside while the next save goes. A piece removed is not sent. Every other refused
  save ends the API's own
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
already through a wall when a move begins may move along it or out of it, never deeper than it began, each piece by
its own depth (per piece, not per wall: see Limits).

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

The box a piece is swept across grows with the move, which during a drag is where the hand is: from the lowest orbit a
pointer near the horizon puts it tens of metres past the wall, and every piece was then in play again, as before the
prefilter. So the move is cut first (`cutToBounds` in `lib/room-edge.ts`). While every moving piece stands wholly on
the floor and a save keeps it, the set can go no further than the floor's bounding box leaves it: no place past that is
kept. The move (dx, dz) is cut to the room the set has to the floor's bounds, a hair past (`BOUND_SLACK`, a hundredth of
a millimetre, more than the floor test's own millionth of a metre, so the cut never takes a place the rule keeps and the
cut move is still one the rule refuses), before the pieces are filtered. A set with a piece through a wall, or one a
save would refuse, is not cut. The bound: a move tries at most 3 (|dx| + |dz|) / 0.05 m + 125 places for the cut move
(the strides of the diagonal and of the four slides, and 24 halvings for each of the five marches), and each try asks
about at most every piece the move can bring near a wall; so the work of a move is at most the pieces times that, and
does not depend on where the hand is. What it does not do: it does not lower that bound for a large set gathered far
from the walls and carried toward one with the hand beyond it, where every piece in the box is asked at each stride of
the room's own width; the probe below measures that case, with the set starting where the room let it stand: 1.7 m, 3.2 m and 3.7 m from the wall in the Saloon, 1.8 m, 2.8 m and 5.8 m in the Grand Hall. A hand far past a wall now leaves the set where a hand a hair
past it leaves it: flush against the wall, sliding along it as far as the hand's other coordinate asks.

Cases hold the counts exactly (`lib/__tests__/room-edge-set.test.ts`): 200 chairs in the Grand Hall carried 3 m west,
the 170 chairs from 6.9 m west of the middle eastward add exactly one question each; and the same set asks exactly as
much with the hand a room-width (21.135 m) and three room-widths (63.4 m) past the wall as with the hand 3 m past it,
and ends flush with the wall, in the room, also at a corner. The time per move is not asserted.

The probe (a lab probe, not in the tree, not a case, asserting nothing on time) builds 200 banquet chairs on a half-metre
grid of the places where a chair stands wholly in the room as the planner draws it, times single calls of `keepInRoom`
by `performance.now()`, the hand drifting 0.4 sin(step) m along the wall, three passes over the hand's distances, and
prints the median, the 95th percentile and the slowest, with the cloud the runner is on. A move's length is the set's
start distance from the wall it is carried to plus the hand's distance past that wall, and every line says the set's
start distance, the hand's distance and the length asked. Two kinds of set: the spread set, 200 chairs spread evenly
over the room and first carried to the west wall, so it starts 0 m from it; and the gathered set, the 200 places
nearest a point of the room, a block about 7 m across that stands some distance from the wall and is carried the whole
way to it, the hand beyond. What each version measured, on hosted runners on Microsoft's cloud:

- The first version (before: 4c2486455's rule file, after: e56444421's) measured the spread set only, the hand 0.2 m to
  6.0 m past the wall on every move: in the Saloon, a median of 7.83 ms to 2.85 ms, 12.39 ms to 4.63 ms at the 95th
  percentile, 14.98 ms to 5.85 ms at the slowest; in the Grand Hall, 0.36 ms to 0.19 ms, 0.69 ms to 0.37 ms, 0.75 ms to
  0.72 ms. It did not put the hand further than 6 m past the wall, which is where the cost of a far hand showed.
- The third push's version (before: e56444421's rule file, after: 84fc69358's) added the hand one room-width and three
  room-widths past the wall, and the gathered set. That set stood where the block nearest the room's middle stands:
  1.7 m from the west wall in the Saloon and 6.3 m in the Grand Hall, so a move asked 1.9 m to 7.7 m, then 14.8 m and
  41.0 m in the Saloon, and 6.5 m to 12.3 m, then 27.4 m and 69.7 m in the Grand Hall. Its figures: in the Saloon, medians of 6.25, 17.98 and 17.41 ms before and 2.18, 2.24 and 2.15 ms after
  (slowest 15.71, 20.81, 19.11 ms before; 2.70, 3.52, 2.52 ms after), for the hand 0.2 m to 6.0 m, one room-width and three
  room-widths past; in the Grand Hall 0.85, 1.97 and 1.94 ms before and 0.15, 0.14 and 0.14 ms after. The sentence that
  this was "a gathered set carried toward a wall" was true of those starts, and not of a longer carry: the Saloon's set
  started 1.7 m away. An estimate from the probe's own cost per check put a carry of 2.5 m to 6 m at 10 to 24 ms
  against the slowest 3.52 ms printed; that probe did not measure one, so the figures do not settle it.
- This push's version measures it: the gathered set is asked to start 1.7 m, 3 m and 6 m from the west wall and starts
  as near as the room lets a block of 200 chairs stand (each line says the distance it got): 1.7 m, 3.2 m and 3.7 m in
  the Saloon, 1.8 m, 2.8 m and 5.8 m in the Grand Hall, the hand at
  the same distances, before (the rule file as e56444421 had it, without the cut) and after. Its figures
  are in the pull request's description and in the lane's note, and not here.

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

On e56444421 (the last push, with the second review's cases), on hosted runners, read raw by the release lead on trees
equal to that head: the web and API typechecks, the web package's whole lint and the tooling tests passed; the whole web
unit suite passed in its two halves (9,579 passed with 24 skipped, and 9,373 passed with 7 skipped, as in CI); the 52
new and edited cases passed, and three more times. On the sources as 4c2486455 had them, the cases that push wrote
failed, by assertion: the plan replaced under a carry 3 of 3, the seats beside a wall 2, the words once the pieces are
back inside 2 of 2, the camera brought down mid-carry 1 of 1, and the 200-chair set's questions (4,883 asked where
1,253 are due). On the default branch's sources the new cases failed: the hand 21 of 21, the keys 12 of 12, the banner 5
of 5, the 2D plan 1 of 1. All 28 planted faults ended in exit 1, each on the case named for it. The repository's own
browser cases that carry, nudge, turn, place or pick a piece: 71 cases, 68 passed, 0 failed, 0 passed on a later try, 3
skipped (the specs' own). Ten cases in Chromium on a live stack passed on that head and failed on the default branch's
sources (first on the carry): a table carried by its top past each wall of the Grand Hall at a low and a high camera
stopped at it, 0.0 mm through every wall, and its mid-drag place was the pointer's path to within 0.5 mm. The edge's cost, from the first probe (the hand 0.2 m to 6.0 m past the wall, 90 moves each; see the cost
section for how it measures): in the Saloon, a median of 7.83 ms before and 2.85 ms after, in the Grand Hall 0.36 ms
before and 0.19 ms after.

On 84fc69358 (the third push), on hosted runners, read raw by the release lead on trees equal to that head: the web and
API typechecks, the web package's whole lint and the tooling tests passed; the whole web unit suite passed in its two
halves (9,583 passed with 24 skipped, and 9,375 passed with 7 skipped); the 58 new and edited cases passed, and three
more times. On the default branch's sources the new cases failed: the hand 23 of 23, the keys 13 of 13, the banner 7 of
7, the 2D plan 1 of 1. On the sources as e56444421 had them, each of the ten cases that push wrote failed, by what it
asserts: the + key and the - key during a carry (the table stays near -11.2 m), the back-inside words (four cases), the
seats line (three cases) and the far hand (5,464 questions asked where 1,073 are due). All 34 planted-fault steps ended
in exit 1, each on the case named for it. The repository's own browser cases that carry, nudge, turn, place or pick a
piece: 71 cases, 68 passed, 0 failed, 0 passed on a later try, 3 skipped (the specs' own). Ten cases in Chromium on a
live stack passed on that head, 0.0 mm through every wall and the table's place mid-drag the pointer's path to within
0.5 mm. The edge's cost on that head is in the cost section.

On this push (the fourth), its own figures (the suites, its cases, its planted faults, the browser
cases and the probe's lines) are in the pull request's description and in the lane's note. Each of its cases below is
written to fail on 84fc69358, by what it asserts, and to pass with the repair; nothing has run on a development machine,
the run on hosted runners is what shows it:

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
- The second push's cases (they passed on e56444421 and failed on 4c2486455):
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
- The third push's cases (they passed on 84fc69358 and failed on e56444421):
  - `components/__tests__/SelectionSystem.room-edge.test.tsx`, a seat key pressed while a table stored outside the room
    is carried: a round with four chairs stored 0.23 m past the Grand Hall's west wall, carried further out, then the
    + key (one case) or the - key (another): the table is back where it was taken up, and no piece stands outside at
    a place other than the one it was stored at. On e56444421 the first assertion (the table's x is -10.8) fails: the
    next pointer move closes the stale gesture without the set-back, and the table stays at about -11.2;
  - `__tests__/save-error-toast-outside-room.test.tsx`: a piece stored outside, dragged to another place outside
    (the banner names it), then undone (one case) or removed (another): the line is the new words and says neither
    "back inside" nor "every piece", and offers Retry. On e56444421 it says every piece it would have refused is back
    inside the room's walls. The two cases of the words once the pieces are back inside are edited to the new words;
  - `lib/__tests__/room-edge-keys.test.tsx`: two tables selected, one stopped at the wall and one free: the free table
    takes its third chair, the wall's table keeps its two, and the line is "Seats changed at Table 7. Seats not
    changed at Table 4: a chair would stand outside the room's walls." On e56444421 it is "Seats not changed: ...". The
    two seat cases of one table (the keys, and the chair dialog) are edited to name the table;
  - `lib/__tests__/room-edge-set.test.ts`: the 200 chairs ask exactly the questions with the hand a room-width and
    three room-widths past the wall that they ask with the hand 3 m past it, end flush with the wall, and at a corner
    are in the room. On e56444421 the far hands ask about all 200 chairs at every place (the box grew with the move).
- The third push's lab probe (not a case) timed one pointer move for 200 chairs, spread over the room and gathered in its
  middle, in the Saloon and in the Grand Hall, the hand 0.2 m to 6 m, one room-width and three room-widths past the
  wall, before (e56444421's rule file) and after, with the hand's distance on every line, and said which cloud the
  runner was on. The third push added five planted faults: the + key leaves the carry open, the - key leaves the carry
  open, the back-inside line says that every piece is back inside (retargeted at the new words), the seats line names no
  table, and the move is not cut to the floor's bounds.
- This push's cases:
  - `lib/__tests__/room-edge-keys.test.tsx`, the + and - keys beside a wall and the store's stock. One: Table 4 walked to the
    Grand Hall's west wall with two chairs (a third would stand past the stored wall), Table 7 and Table 9 free with one
    chair each, the store holding one chair more than stand, the three selected and + pressed: Table 7 changes, Table 4 is
    left for the wall and Table 9 for the stock, and the line is "Seats changed at Table 7. Seats not changed at Table 4:
    a chair would stand outside the room's walls. Seats not changed at Table 9. <the chair's name>: 5 in store, this
    needs 6." Another: Table 4 and Table 9 only, the store holding exactly the chairs that stand: no table changes, and
    the line is "Seats not changed at Table 4: a chair would stand outside the room's walls. Seats not changed at Table
    9. <the chair's name>: 3 in store, this needs 4." On 84fc69358 the walls' line, posted last, took the store's
    line's place, so the text stops after the walls' sentence (the first case ends "... outside the room's walls."
    after Table 4, the second reads "Seats not changed at Table 4: ..." alone); the failing line is the assertion on the
    notice's text;
  - `components/__tests__/SelectionSystem.room-edge.test.tsx`, a key pressed while a table stored outside the room is
    carried: Ctrl V (a free chair copied beforehand, the floor point under the pointer given by the case as 2, 2): the
    table is back where it was taken up and the copy stands where the pointer was. On 84fc69358 the paste is a new undo
    step, which makes the carry's gesture stale before anything closes it, the next move of the pointer closes it without
    the set-back, and the first assertion (the table's x is -10.8) fails at about -11.2. The + key and the - key
    (separate cases): the one line says both, "Set back where it was. A piece cannot be set down outside the room's
    walls. Seats not changed at Table 4: a chair would stand outside the room's walls." On 84fc69358 it is the seats
    sentence alone, which took the set-back's place in the same tick;
  - `lib/__tests__/planner-keymap.test.tsx`: ten cases, one for each key that edits (Q, an arrow, Delete, +, -, C, Ctrl G,
    Ctrl Shift G, Ctrl D, Ctrl V): the scene's close of a carry is called once, and before the edit has written anything.
    Nine pass on 84fc69358; the Ctrl V one fails, where the close is never called ("expected [] to have a length of
    1"). Two more: a refusal of Ctrl G across two tables follows the set-back line in the one line (on 84fc69358 it is
    the refusal alone), and an edit that says nothing (a seat added) leaves the set-back line as it was (it passes on
    84fc69358; it holds the new code to saying a line once).
- This push's lab probe (not a case) now carries 200 gathered chairs to the wall from the starts the room let a block
  stand (asked for 1.7 m, 3 m and 6 m: 1.7 m, 3.2 m and 3.7 m in the Saloon, 1.8 m, 2.8 m and 5.8 m in the Grand Hall),
  the hand at the same distances, and prints on every line the set's start
  distance, the hand's distance and the length of the move asked, before (e56444421's rule file) and after.
- Planted faults added: the closing seats line without the tables the stock held, a stock sentence that names no table,
  Ctrl V without the close, the close that does nothing, a set-back line replaced by the key's own: five, each failing the
  case named for it; three older faults (the + key and the - key leave the carry open, the seats line names no table) are
  retargeted at the new code.
- Checked on hosted runners on this head, the figures in the pull request's description: the cases on hosted runners, three times, on 84fc69358's sources and
  on the default branch's (where each must fail); one planted fault per rule; the web and API typechecks; the web
  package's whole lint; the planner's browser specs; and the ten live cases in Chromium. No browser case was added by
  this push.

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

The second review of e56444421: no blocker and no major finding; the six answers above held, and four minor findings
and the record were left for one more push.

1. The + and - keys did not close a carry in the hand as the other editing keys do, so a piece stored outside, carried to
   a new place outside, was left there (above): they close it first now. A save that lands during a carry and whose
   answer cannot be matched to the pieces sent also ends it without a set-back: left as a limit, with the reason
   (Limits).
2. The back-inside line could still be untrue (a piece dragged to another place outside, then undone or removed): the
   words say only that no piece would be refused now (above).
3. The edge's cost was cut and not bounded: a hand far past a wall put every piece back in play. The move is cut to the
   floor's bounds first, and the bound is said (cost section).
4. "Seats not changed" was posted when other tables did change and named none: it names the tables left as they were
   and says which changed (above).
5. This record: the last push's results are in Checked, with the edge figures, the hand's distance and how the probe
   measures; "never deeper" carries its per-piece qualifier here and in `lib/room-edge.ts`.

The third review of 84fc69358: no blocker; the answers above held, and four things were asked in one push.

1. The seats line for the walls took the place of a stock shortage posted earlier in the same press (it is new with this
   pull request: on the default branch the shortage stood). One line now says the tables that changed, the ones the
   walls held and the ones the stock held, with the store's words (above).
2. Ctrl V closed no carry. It does now, with every other key that edits through `asOneUndoStep`; the keys are the turn
   keys (Q, E, R), the arrows, Delete and Backspace, + and -, C, Ctrl G, Ctrl Shift G, Ctrl D and Ctrl V, all through one
   function. Undo and redo (Ctrl Z, Ctrl Shift Z, Ctrl Y) are not edits of that kind: where a step is applied they replace
   the plan the carry began on, which writes nothing and leaves the new plan as loaded (above); where there is nothing to
   apply, as for Redo during a carry, they change nothing and the carry goes on (the fourth review, below). The edits made
   from a panel (the inspector's fields and buttons, the cards, "Move it clear", Line up, Move, Replace) are not keys: see
   Limits. The one carry that still ends outside without a set-back is the save whose answer cannot be matched (Limits), as
   the line above says; this holds with T-981.
3. After + or - set a carried table back, the seats line replaced the set-back line in the same tick; the one line says both
   (above).
4. The probe sentence said what the figures do not show: the gathered set started 1.7 m (Saloon) and 6.3 m (Grand Hall)
   from the wall, not 2.5 m to 6 m. The cost section says what each version measured, and this push's probe carries the set
   to the wall from the starts the room let it have: 1.7 m, 3.2 m and 3.7 m in the Saloon, 1.8 m, 2.8 m and 5.8 m in the
   Grand Hall (asked for 1.7 m, 3 m and 6 m).

Not done, named under Limits: cutting a set with one piece through a wall (T-975).

The fourth review of 4188c79d6 passed it, on the condition that its own run was green, and found one more stale carry, owed
as a follow-up in T-981 (its own record):

1. Redo pressed during a carry. Undo and Redo cleared the carry's gesture before finding whether there was a step to
   apply, so pressed with nothing to apply, as Redo always is during a carry, they ended the carry as a replaced plan does:
   nothing closed it, the next move of the pointer closed it without the set-back, and a piece stored outside stayed at its
   new place outside. They clear it only once a step is applied now (above).
2. This record said Undo and Redo replace the plan the carry began on: that is so only where a step is applied (above,
   and in the answers to the third review). It also gave the probe's start distances as asked (1.7 m, 3 m and 6 m) and not
   as the room let the sets stand (above).
3. A held +, - or arrow lost the set-back line at its first repeat, which has no carry to close and said its own line
   alone. A repeat keeps the set-back while it is the line standing (Limits).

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
- Where several tables are re-seated at once, one table kept for a held note and one stopped by a wall or held by the
  store's stock say only the note's line.
- A held +, - or arrow keeps the set-back that its first press said only while that line is the one standing: the
  planner's line clears itself after six seconds, and a line another action has since posted is not taken back, so a
  repeat then says its own line alone.
- A save that lands during a carry, and whose answer cannot be matched to the pieces sent (the rows it inserted differ in
  number from the new pieces it sent, `placedIdsOf` in the editor store), ends the carry where it stands, outside, with no
  set-back. It needs a save in flight that lands during the carry. The editor drops the carry's gesture at that save
  and empties its history, because the answer cannot identify the pieces the carry holds; the scene closes the carry
  from the editor's own update of itself, while that update is being made (the editor's subscription in
  `SelectionSystem.tsx`, run by the update that installs the answer). A set-back there would be a write to the
  placement store made from inside that update, while the scene's bridge is itself mirroring the answer into it, in an
  order that reading does not settle; it could name pieces by ids that very save could not match (a piece the save
  placed has a local id, and its row in the answer could not be matched to it); and it could not be the carry's one undo
  step, because the history it belongs to has just been emptied. So it is not made. The piece stands where the carry left it; the next save is refused by name, with Show, as
  for any piece outside. No case reaches it. (Read, not run.)
- The edits made from a panel (the inspector's fields and buttons, the cards of the heads-up display, "Move it clear",
  Line up, Move and Replace) go through the same undo step and close no carry, and none can be pressed during one: a mouse
  carry holds the pointer on the canvas, and a finger's lift whose gesture goes stale is cut off by the scene's touch path
  and the piece put back where it was lifted (`returnLiftedPiece` in `SelectionSystem.tsx`). A button focused beforehand
  and pressed from the keyboard during a mouse carry could still reach it; a press on the canvas moves the focus off a
  button by the browser's default, which nothing in this tree prevents (inferred, not run; no case reaches it).
- The edge's cost is bounded by the room and the set, not by the hand, and the bound is not small: 200 chairs gathered far
  from a wall and carried toward it, the hand beyond it, are asked about at every stride of the room's width. The
  probe's lines for the gathered sets that start 1.7 m, 3.2 m and 3.7 m from the wall in the Saloon (1.8 m, 2.8 m and
  5.8 m in the Grand Hall) show what a carry to the wall costs
  (the figures are in the pull request's description; the third push's probe measured only a set that started 1.7 m from the wall in the Saloon and
  6.3 m in the Grand Hall); making it smaller (asking each place only about the pieces near a wall at that place) is a
  change of its own.
- A set with any piece through a wall is never cut to the floor's bounds (`lib/room-edge.ts`), so its cost still grows with
  the hand's distance, as it did before the cut. Cutting it with the extents of the pieces that stand on the floor,
  whenever a save accepts every piece, would keep the cut to refused places only. A change of its own: T-975.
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
