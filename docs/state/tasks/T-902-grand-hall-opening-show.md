# T-902: the Grand Hall's opening show never holds the planner up

- Status: in review. [#690](https://github.com/codemaker66/omnitwin/pull/690) is open and ready, and goes through the
  GPU gate. Not merged, not deployed.
- Impact and effort: not set.
- Dependencies: T-798.
- Source: the December audit (T-798), and the release reviews of #690's heads, 21 December 2026.

## What changes

The first time a layout opens on a device, or when Present is pressed, the planner plays an opening show in the drawn
Grand Hall: the furniture flies in from the windows. Seven things in it are repaired.

- **A show file that will not download.** The 3D hall stood with "The 3D view stopped", and "Try 3D again" failed
  every time until a reload. The hall now stands as placed with nothing held, the camera stays the person's own, and
  Present does what it does without the show. The file is loaded as optional code, so a failed download never has
  the planner reload in the middle of work: before, a build's preload error reached the stale-file rule, which
  reloaded the whole page where the server answered. After a real release a chunk the planner asks for once the
  show's own file has finished downloading still finds the stale build; while that file is on its way every script
  failure is exempt (T-980, below).
- **A long piece by the window wall.** A piece set against the window wall away from a window, or too large for the
  window it stands before, never grew to its full size: one away from a window stayed a dot, so the show never ended
  and the camera stayed held until someone pressed Skip twice or Escape. Such a piece is now let out of the window's
  size limit once it is out of its opening, comes straight down onto its place, and is kept off the plaster of every
  wall (the window wall, and an end wall where it stands in a corner). The plan keeps its neighbours clear of it while
  it comes down and while it settles.
- **A finger or the mouse on the room during the show.** A press on the room only hurries or ends the show. Its moves
  and its lift belong to the show too, for as long as the pointer is down, even if the show has ended meanwhile (a
  pinch's two fingers each). Before, a finger that moved started a box selection from wherever the last press had
  been, which selected pieces nobody chose and held the camera's keyboard pan; and a finger held on a landed table
  lifted it and carried it (the audit's finding, read from the code). A mouse that goes down during the show on the
  Skip, or on a control of the planner's chrome, not on the room, is not the show's to answer, but the planner never
  heard its press either: what it does on the room, dragged onto it, its moves and its lift there, is kept from the
  planner the same way, until it lets go. Its press, its moves anywhere else, its lift on the Skip and the Skip's click
  are not kept, so the Skip still hurries the show and then ends it. Before, such a drag started a box selection from
  the last press the planner had heard, and its lift over the room kept the selection (read from the code by the
  review of 070a834fa).
- **The first autosave.** The show goes on when the save's answer only renames pieces or rounds them to the stored
  precision. A real edit, down to a nudge of a centimetre, still ends it.
- **An emptied floor.** A floor emptied under the hold (an undo, a co-editor) gives the room back.
- **A 3D view built again.** An older show that leaves late, while the newer one holds the room or plays, touches
  nothing the newer holds: it publishes nothing, hands no camera back, returns none of the planner's layers and takes
  up no request.
- **The plan's work.** The plan flies a piece on at its place for about 0.66 s after it lands only where that is
  compared with a piece let out, and only once the two meet in time. A layout with no piece let out plans in the steps
  it always took. The search for a clear start is bounded by the end of the last flight already scheduled. Planning 180
  seats takes about 56 ms on a 4-core hosted runner in Chromium, and about 220 ms with its CPU slowed four times (within 4 % of the default branch's 54 and 215 ms).

No migration, no dependency and no new words on screen.

## Checked

- Each rule has a case written to fail on the code before it, and a planted fault written to be caught by that case.
  The pull request's description gives what the hosted runs showed.
- The plan's time was measured in Chromium with the CPU as it is and throttled four times, before and after, on the
  180-seat dinner and on a buffet of eleven trestles along the window wall, on a 4-core hosted runner in Chromium, the median of 15 timed runs after 3 to warm the code, twice each, the plan the same at every run: the 180-seat dinner (no piece let out) 56 ms against the default branch's 54 ms and the head before this change's 62 ms, and with the CPU slowed four times 222 ms against 215 and 250 ms; the eleven trestles along the window wall (all let out) 8.5 ms against 7.6 ms before this change (the default branch lets none out and plans them in 1.3 ms), and 35 ms against 30 ms slowed four times; the dinner with that buffet 78 ms (80 ms on the default branch), and 308 to 327 ms slowed four times (318 ms on the default branch). A second runner of another CPU gave the same order, this change's figures 13 to 22 % higher there.

## Open

- A show's total length has no upper bound: it ends when every piece is at rest. Six 6 ft trestles end to end take
  10.346 s and 10.317 s (two seeds) against the 8 s clip; a longer buffet would take longer.
- A piece the window's limit leaves alone flies as it always has, a tall one tipping and swinging into a wall's
  plaster as it comes down. Measured on 20 December by the corners of each piece's box: up to 333.8 mm into the
  window wall (the television) and at least 331.8 mm into another wall (the mic stand). That is today's look, reported
  and not changed. The catalogue sweep now prints this figure for pieces never let out apart from the pieces let out,
  which are held to a millimetre at every wall.
- The centimetre by which a piece may meet a neighbour already standing is held for 6 ft trestles end to end. It is
  not held where a dinner chair comes down beside a lectern already standing (130.5 mm at one seed), for a taller
  piece set close beside another tall one, or for single chairs in a row by the wall.
- The show's remaining pointer edges (T-979). The pointers the show took, and those that went down off the room, are
  kept by the show: if the show is removed mid-gesture (a room change, Walk, the 3D view built again) the rest of the
  gesture reaches the planner. A finger already down before the show starts is not the show's, and its hold timer can
  lift a piece the show has hidden. A pen whose lift was never seen stays taken until its next press (only a mouse is
  freed by a move with no button down). An older show leaving during the newer one's 1.2 s held ending still cuts that
  ending short.
- The exemption window of `loadOptional` (T-980). While the show's file downloads, every script failure is exempt from
  the stale-file reload, not only the show's own: after a release, a needed chunk that fails in that window does not
  reload the page, and the planner can then come up without the camera's stage hold and the selection outline (a race
  the review of 070a834fa inferred from the code, not reproduced). The exemption should be scoped to the optional
  import's own failure.
