# Surveyed rooms: the room-driven path

The planner draws one room as surveyed, the Grand Hall: measured relief walls wearing the scan's
photographs. That code ([the Grand Hall model](grand-hall-model.md),
`packages/web/src/components/grand-hall/`) is written for one room with four named walls and reads
everything from constants. Other rooms, the Saloon first, are drawn by a second path that takes
everything from a record published with the room's files. The Grand Hall's code and pixels are
untouched; the two paths share only pieces that were already room-neutral.

Code: `packages/web/src/components/surveyed-room/`. Version 1 (13 November 2026) draws a room on a
development page. Since 14 November it is also mounted in the planner's scene, behind a per-device
switch ([In the planner](#in-the-planner)). The Saloon is the first room listed in the registry
([#517](https://github.com/codemaker66/omnitwin/pull/517)), with its files under
`packages/web/public/rooms/saloon/survey-2026-07-11`: a device that asks for surveyed rooms sees it
in the planner; every other visitor sees the plain room as before.

## What draws a room

| File | What it does | Imports three |
| --- | --- | --- |
| `survey-record.ts` | The `survey.json` schema (Zod), checked as a whole | no |
| `room-frame.ts` | Wall frames, bounds and area from the outline | no |
| `relief-container.ts` | Reads a GHR1 relief file for any ids | no |
| `thing-mesh.ts` | Reads a VTH1 mesh: one thing that stands in a room | no |
| `room-atlas.ts` | A wall-local point's place in the wall atlas | no |
| `room-registry.ts` | Which rooms are surveyed, and the per-device switch | no |
| `room-visibility.ts` | Which walls, and whether the ceiling, the camera's side lets it see | no |
| `room-status.ts` | How the planner's surveyed room stands, and the caption's words for it | no |
| `room-opening-view.ts` | The planner's opening view of a surveyed room | no |
| `use-planner-surveyed-room.ts` | The planner's seam: which survey its room has, and the one place the rest of this folder's code is asked for | no |
| `PlannerSurveyedRoom.tsx` | The code that seam asks for: reads the venue, loads the survey, says how it stands, hands the scene the room and its opening pose | no |
| `load-survey.ts` | Fetches and checks one record, with typed failures | no |
| `room-geometry.ts` | Walls, ceiling and floor as plain typed arrays | no |
| `use-surveyed-room.ts` | Loads record, reliefs and things' meshes, builds the surfaces, one typed state | no |
| `room-lab.ts` | The development page's query and camera poses | no |
| `photo-loader.ts` | One photograph: fetched, held to the size and the SHA-256 its record lists, decoded off the main thread | no |
| `file-hash.ts` | A file's SHA-256 where the page can work one out, and the report of a served file that is not the recorded one | no |
| `room-buffers.ts` | The arrays as geometries (three surfaces, one a thing), and which walls are drawn | yes |
| `room-sight.ts` | Keeps what is drawn in step with the camera's side | yes |
| `room-photos.ts` | The photographs and the things' pictures: placeholders, off-thread decode, swap, disposal | yes |
| `room-materials.ts` | Unlit photograph materials (TSL) for the three surfaces and each thing, and their grade | yes |
| `SurveyedRoomModel.tsx` | The React Three Fiber component | yes |

A room is three draws: its walls (every wall in one geometry), its ceiling and its floor. What
stands in it and stays in it is one more draw a thing ([Things](#things-what-stands-in-a-room)).

- **Walls.** Each wall's relief entry is placed on its outline segment's frame: `(u, v, depth)` goes
  to `origin + tangent·u + up·v + normal·depth`, and takes its colour from the atlas at `(u, v)`
  whatever its depth, since the elevations were photographed along the wall's normal. A wall without
  a relief entry is one flat quad to its height (`buildWallGeometry`); the loader never uses that
  fallback, because it refuses a relief file that does not hold exactly the record's walls.
- **Ceiling.** Its relief (`u` = planner x, `v` = planner z, `y` = reference − depth), or without one
  the outline at `room.ceilingHeight`. Its photograph covers `ceiling.extent`.
- **Floor.** The outline at y = 0, cut into triangles by ear clipping, since an outline need not be
  convex (the Saloon's has four reflex corners). Its photograph covers `floor.extent`.
- **Facing.** Every triangle of the room's own surfaces is counter-clockwise seen from inside the
  room and only their front faces are drawn (a thing that stands in the room is the one exception:
  it draws both sides, [the rules](#shared-with-the-grand-hall-and-not)), so a flat wall is seen
  from inside and vanishes from outside. A relief wound the other way
  would draw as nothing, so it is refused by name. Real reliefs keep a few slivers folded back on
  their steps (1.5% of the Grand Hall's triangles, 0.1% of its area); the test is on the whole
  surface. Front faces alone leave a wall's relief floating when the wall is seen from behind, so
  whole surfaces are also taken away by the camera's side (next section).
- **Photographs.** Shown as taken: they hold the light of the day of the scan. The grade is three
  uniforms (`RoomGradeUniforms`): `exposure` and `tint` over the room, and `glow`, which the walls'
  glass is multiplied by in their place. The atlas's alpha marks glass (255 − 127 × glass), and
  glass lit from behind (the Saloon's stained windows) should not follow a mood that dims the room.
  At the defaults (1, white, 1) every surface is its photograph.
- **Edge-on faces.** A face its photograph saw edge-on (a doorcase's side, a coffer's side) would
  stretch one row of texels into streaks, so it takes a coarser mip instead, as the hall's walls do:
  2.5 levels, or 4 for a wall face turned up or down. A face's direction comes from its position's
  screen derivatives, never from the normal (reading the normal in an unlit material's colour upset
  the pass's normal target in the hall).

## What the camera's side takes away

Seen from outside and above, where the planner's cameras usually are, a wall's flat face is culled
but the tops of its cornice, the sides of its piers and the returns of its bays still face the
camera, and floated as ribbons where the wall should have gone (seen on 14 November). So
(`room-visibility.ts`, plain numbers in the room's own frame):

- **A wall is drawn while the camera is on its plane or in front of it, and not once the camera is
  behind it.** The plane is the wall's outline segment, depth 0 of its relief, whatever stands
  proud of it (the Saloon's relief stands up to 0.9 m proud and 0.8 m back).
- **A short wall goes with its neighbours.** A wall of `RETURN_MAX_LENGTH` (0.6 m) or less, a
  bay's return, is also not drawn while the camera is behind both its neighbours' planes: it faces
  along the side that has gone and would stand alone as a strip. A longer wall between two that
  have gone is a wall of the room (the side of an L's arm) and stays.
- **The ceiling is not drawn while the camera is above its height** (its relief's reference, or a
  flat ceiling's own).

The plain shell decides the same way (`stores/visibility-store.ts`): the camera's signed distance
from each wall's plane, the wall gone at or past it. What does not carry over: its fade (these are
opaque photographs in the scene pass, with its normal and motion outputs and no blending to fade
through), its four walls by compass side (here one plane a wall), and its Cut and Full modes (a
surveyed wall has no body to show from behind, so it is always cut by the camera's side).

Edge cases, on purpose. A camera exactly on a plane sees that wall edge-on: its flat face covers
nothing and its relief's sides are seen truly, so it is drawn; the rule keeps no state, so a still
camera never flickers. A wall pops as the camera crosses its plane, which is where its face covers
least; what is left to pop is its relief's profile. A camera behind a wall's plane but inside the
room (an outline need not be convex) loses only walls turned from it. A camera inside a recess
deeper than the wall's plane (a window's reveal) loses that wall; the planner's cameras do not
stand there.

**How the walls are switched** (`room-buffers.ts`). The walls stay one mesh, one material and one
draw: the indices of the walls to draw are packed to the front of the walls' index and the draw
range covers them; the ceiling's draw range is all or nothing. A draw range is what three both
draws and raycasts, so a surface that is not drawn is not met by a measuring ray either. One mesh
a wall would be a draw, a render object and a set of uniforms a wall in every pass, and three
raycasts a mesh whether or not it is visible; geometry groups need a material array, which no
other mesh of the planner has. The cost here is writing the index again when the set of walls
changes, a few times in an orbit (the Saloon's is 75,651 indices, 0.3 MB). The walls' index is a
32-bit copy of its own from the start: three r186's WebGPU backend replaces a 16-bit index array
with a 32-bit copy at first upload, after which writes to the first array would reach nothing.

**When it is decided** (`room-sight.ts`, `SurveyedRoomModel`). Each frame before it is drawn, and
written to the buffers only when the camera has changed sides. A camera moved later in the same
frame, by an owner whose turn comes after the room's, is drawn once as from where it was; the
model sees that after the frame and asks for one more, so the view never rests on the wrong walls
whatever order the frame's subscribers run in.

## In the planner

**The Saloon, listed.** The registry (`room-registry.ts`) lists one room, the Saloon, under its
space's slug `saloon` (the slug the API's seed gives the space, `packages/api/src/db/seed.ts`, and
the web's own room data, `TRADES_HALL_RUNTIME_ROOMS` in `@omnitwin/types`; its record's `slug` is the
same, and the load refuses a record whose slug is not the entry's). Its entry is the folder
`/rooms/saloon/survey-2026-07-11`, the record's own revision, 3, and its own opening view (below).
The revision was 1 until the counter's legs were rebuilt, and 2 until the loudspeaker's rear was
drawn: each time the record and one thing's two files changed in place, and the revision goes up
with any file that does, so that every file is asked for under the new number and no browser pairs
the new record with a file it kept. That rule is kept across merges to production. Within one
pull request a set can change under its number: revision 2 went out in two forms on its own pull
request's previews (the counter as first pushed, and as pushed again after review), and a browser
that kept a preview of the first can show that set whole, or a mix the loader refuses. Production
never served the first. So a look is judged from frames or from a fresh browser profile, not from
a preview a browser has seen before.
A page that still lists the older number (a tab left open across the deploy) asks for every file
under that number and is sent what the folder now holds. The record is then refused by its
revision, and a relief or a mesh that is not the size the page's own record lists, or has not the
SHA-256 it lists, is refused by that (`use-surveyed-room.ts`). A photograph, or a thing's picture,
is held to that size and then to the SHA-256 the record lists (`photo-loader.ts`, added with
revision 2, the first change in
place of a picture already served). So a tab that kept an older record and an older mesh cannot
draw that mesh in a newer picture, whose texture pages may lie elsewhere: the picture is refused
as one that failed, the thing stays in the plain tone and the caption says so, until the page is
loaded again. That holds for a page whose own code has the loader, so from the raise after
revision 2 on. A tab opened before revision 2 was deployed runs the code from before it, which
held a picture to nothing: for that one raise it could still draw the older counter mesh in the
newer picture (surveyed rooms asked for on that device, the tab left open across the deploy, and
a cache that kept the older record and mesh but not the picture). The reliefs' and the meshes'
SHA-256 came later still, with the change that drew the loudspeaker's rear: a tab opened before
that change was deployed holds them to their size alone. One limit remains. A page can work out a
SHA-256 only in a secure context (https, or localhost): a development server reached by another
name over plain http holds every file to its size alone.
To see it, open the planner on the Saloon with `?rooms=surveyed` added to the address: the device
remembers the choice. To go back to the plain room, open it once with `?rooms=plain`.
`room-registry-files.test.ts` holds every listed entry to its files: the folder is under
`packages/web/public`, its `survey.json` is read by the web's own reader and is that room's at that
revision, every file the record lists (its own eight, its three things' six, the detail tiles' index
and the 288 tiles that index lists) is there with the bytes and SHA-256 recorded, and nothing else
is. An entry cannot point at a missing, partial or mismatched set. The same test loads the Saloon
whole through the planner's own load (`loadSurveyedRoom`), its reliefs and its three things' meshes
included, each held by that load to the SHA-256 its record lists. A published set is byte-exact in git (`.gitattributes`: `packages/web/public/rooms/**`,
all but the Grand Hall's folder, which came before the rule and is left as it was), so every
checkout holds each of its files as the record lists it.

**What the listed Saloon still shows that it should not** (known, not fixed here):

- **Its outline is not the planner's.** The planner's own Saloon (`data/room-geometries.ts`: 11.9 m
  by 6.9 m with alcoves) is not the room as surveyed (12.19 m by 7.47 m). Where furniture may stand
  and the walls drawn disagree by a few tenths of a metre, until the measured outline replaces the
  planner's in a change of its own (see "Unchanged" below).
- **What stood in the room** where an edit has not replaced it: soft tops on two pediments, streaks
  on the window arches' reveals, and a dark strip down one wall corner. The floor's photograph
  still has the dark mark under the piano and the loudspeaker's own picture under the counter, each
  with its thing now standing on it, and the loudspeaker's cable lying on the floor beside it.
- **The hearth.** The fireplace's hearth draws as a long smear down into the floor. It is a fault of
  the room's photographs, not of an edit, and nothing here mends it.
- **Its things from close by.** The scan saw little of the piano's keyboard end and of the piano's
  and the counter's undersides. The grey shapes at the piano's feet are the steel trolley it stands
  on, as the scan has it. Of the loudspeaker under the counter the scan has the front, the room's
  half of each side and, at a slant, the top; by the wall it has only faces that cave in. So from
  0.57 m before the wall back to 0.11 m it is not the scan's: its own outline there, where the scan
  last has it whole, is carried straight back and closed (the record's `repair.rear`;
  [the things](#things-what-stands-in-a-room), below). The drawn faces wear the picture its skin
  has along the cut, drawn out: near black, as its own faces are. Where its back stands is chosen,
  not measured: no photograph shows it. Its top is where the scan closes it at the cut: the stations
  saw it only at a slant, under the sideboard, and it may stand up to 4 cm higher. It has no
  underside. Of the
  counter's thin legs the scan has two sides of each inner front leg and ragged ends at the front
  feet, so from the floor to 0.52 m its six legs are not the scan's: each is rebuilt there as a
  plain square taper, every face of it wearing the scan's own picture of one leg's front, and the
  scan's own pieces of each leg are cut away up to that height
  (the record's `repair.legs`; [the things](#things-what-stands-in-a-room), below). The turned cuff
  and the spade foot of the real legs are not drawn. Where the body's own foot dips under 0.50 m
  beside a leg it is cut at 0.52 m with the leg: beside each outer front leg the body ends up to
  2.6 cm above where the scan has it, and the end panel's lower edge steps there, a few
  centimetres behind the leg. At each back leg three triangles of the underside pass into the
  rebuilt leg, about 4 cm2 of them inside it (two through its inner side at 0.445 to 0.465 m, one
  through its front in its top centimetre), and beside each inner front leg the scan's underside
  begins at 0.500 m and stays, about 28 cm2 of it below the legs' top (both as the release review
  of the legs measured them). From the front, obliquely and from across the
  room all three read as what they are. From below knee height the piano and the loudspeaker are
  open or rough, and so is the counter's underside.

`components/editor/PlannerScene.tsx` draws a surveyed room in place of the plain shell when all of
these hold:

- this device has asked for surveyed rooms: `?rooms=surveyed`, remembered; `?rooms=plain` turns
  it off again;
- the room is listed in the registry under its space's slug;
- the space's venue has been read and is Trades Hall. Another venue's room of the same slug, or a
  venue not yet read or unreadable, keeps the shell. (The Grand Hall is never asked about: it keeps
  its own model.)

Where the switch is off, or the room has no survey, nothing changes and nothing is asked of
anyone: no code is fetched, no venue is read and no file is fetched.

### What the planner carries for everyone, and what only a survey brings

The house rule for code behind a switch is that the planner every visitor loads pays for the
switch's seam and nothing else. So the folder is in two parts, and
`src/__tests__/bundle-splitting.test.ts` holds the line between them:

- **The seam, in the planner's own file.** `use-planner-surveyed-room.ts` (the switch, the staged
  folder, the registry's entry for the room, and the hook the scene calls), `room-registry.ts`
  (its entries are data: the Saloon's is a slug, a folder, a revision and the six numbers of its
  opening view), `room-status.ts` and `stores/surveyed-room-store.ts` (the caption's words and what
  they are said of). The scene imports nothing else of this folder. `CameraRig.tsx`, which every
  room's planner loads, only asks an opening that is a function for the window's shape (a few
  lines); it holds no fitting of its own.
- **Everything else, in a file of its own**, asked for through one dynamic import
  (`surveyedRoomCode.load` in the seam, behind `React.lazy`) and only once a survey is asked for:
  `PlannerSurveyedRoom.tsx` and what it reads (the venue read, `use-surveyed-room.ts` with the
  record's schema, the relief reader and the geometry, `room-opening-view.ts` with both openings'
  fitting, and `SurveyedRoomModel.tsx` with its buffers, materials and photographs).

How the two meet. The scene calls `usePlannerSurveyedRoom(space, eligible, dimensions, fov)` and
gets back three things: `model` (the room to draw, a `SurveyedRoomModel` element, or null),
`opening` (the camera's opening for it, a pose or a pose for each window's shape, or null) and
`loader` (an element to mount once beside the
canvas, or null). The loader is the lazy `PlannerSurveyedRoom`: it draws nothing, loads the survey
and hands the room and the pose back through a stable callback. It is mounted outside the canvas
so the survey loads whether or not the canvas is up yet, and is kept when a canvas is rebuilt. The
seam draws a room only while it answers the request the planner is making now (the survey and the
space's venue, one object while both stand), so a room handed back for an earlier request is never
drawn, not for one pass.

- **Loading.** From the moment a survey is asked for the room is arriving, and the caption says so
  with the shared Activity motion: first its code (the caption reads "Loading the Saloon as
  surveyed" before anything of the survey has been fetched), then its files, counted. The status
  is set in the same pass that asks, so nothing reads the room as settled while its code is still
  on the way (`window.__plannerLab.ready()` included). The plain shell stays, on its parchment,
  until the survey's record and reliefs have loaded and its surfaces are built; then the surveyed
  room takes its place in one step, in a plain tone, and its photographs follow. The room never
  blanks. A room whose venue turns out not to be Trades Hall's, or cannot be read, stops being
  said to arrive once that is known: the caption falls quiet and the shell stays.
- **Failing.** If the survey cannot be loaded the shell stays and the planner says so through its
  quiet caption (`editor/cockpit/RoomResolveCaption.tsx`, the one that speaks for a capture and for
  the Grand Hall's surfaces): "The surveyed Saloon could not load, so the room is drawn plainly.
  Planning is unaffected." The file and reason are kept in `stores/surveyed-room-store.ts` for a
  developer. The same caption counts the files and then the photographs in, with the shared
  Activity motion only while something is arriving, and keeps a still note if a photograph failed.
  On a phone, where the caption is otherwise kept off the stage, a failure still shows.
- **Failing to fetch the code.** The same failure, with the reason kept as "the room's code
  (import): ...". The lazy component is mounted only after the seam's own request for the code
  has come back with it, so a failed download can neither suspend the scene without end nor throw
  into it. A failed request is not remembered: the next room asks again. A chunk that will not
  load rejects: the page's listener never prevents Vite's default (`route-error-boundary.tsx`),
  and its one reload, for a build replaced by a deploy, follows only once the app's own server
  has answered. An import that resolves with nothing is still treated as a failure, never as
  code to mount.
- **Surround, fog, camera response.** A surveyed room stands as the Grand Hall does: the dark
  surround (`#120e0b`), no fog, and the Neutral tone curve that leaves photographs as taken
  (`CaptureToneMapping`'s `photographedRoom`; under the planner's default film curve they would be
  regraded). With its near walls and ceiling taken away the surround shows through every opening,
  and photographs of a lit interior hold against a dark ground, not against paper brighter than
  they are. The blueprint ink is not drawn over it. All of this follows what is drawn: while the
  shell stands (loading, failed) the scene is the plain room's.
- **Light.** The photographs are unlit. The furniture keeps the planner's own rig for a plain room
  (`RoomLighting`'s hemisphere and ambient), now under the Neutral curve.
- **Unchanged.** Where furniture may stand, the room's bounds, snapping, the camera's limits and
  what is saved all come from the room's data (`data/room-geometries.ts` and the space), not from
  how it is drawn. The Saloon's surveyed outline (12.19 m by 7.47 m with two 0.24 m bays) is not
  the planner's Saloon (11.9 m by 6.9 m with four 0.6 m alcoves, a box 13.1 m long); replacing a
  room's outline data is a separate piece of work.
- **A room's own opening view.** A registry entry may name the room's own opening pose, chosen on
  a render: the camera's position and target in the planner's frame, metres, as captured on a wide
  window. The Saloon's is straight on from the fireplace side with its three windows centred,
  position (0, 8.741, 10.317) and target (0, 1.1, -0.2), chosen on a 1536 by 704 window; choosing
  another is one line of the registry. The rig is handed a pose for each window's shape (width over
  height; `surveyedRoomChosenOpening` in `room-opening-view.ts`, `defaultPose` as a function in
  `CameraRig`): where the chosen pose holds the room as surveyed in frame (the eight corners of its
  drawn walls' and floor's box, with 5% of the frame clear around it) the camera opens exactly on
  it; on a narrower landscape window, down to the rig's limit of 1.2, it stands back along the same
  line of sight until the room is in frame. Never nearer than the chosen pose, and never past the
  camera's limit for the room. On the Saloon as built that is the chosen pose at 1536 by 704; on
  the flat-walled fixture the tests use it is the chosen pose (13.0 m from its target) on any
  window wider than about 1.71 (16:9 is 1.78), and at 6:5 the camera stands 16.05 m back. A
  portrait window keeps the planner's interior angle. The rig asks again when the
  window changes shape while the camera has not moved from the opening, and keeps a view a hand
  has moved, as it does for the Grand Hall's fixed pose (it keys that on the function itself,
  which is one object for as long as the room, its entry's pose and its data's numbers stand). A
  room whose entry names no pose opens as below.
- **Opening view.** On a landscape screen a surveyed room opens on the planner's own view of the
  room (the same target and the same line of sight, from `lib/camera-rig.ts` and the room's data)
  from further back: as far along that line as puts the room as surveyed in frame, its drawn walls
  and floor from the floor to the walls' tops, with 5% of the frame clear around it
  (`room-opening-view.ts`). Never nearer than the planner's own opening, and never past the
  camera's limit for the room, which is as far as a hand can zoom out. The planner's own opening
  stands the camera above the room and inside its outline, in front of every wall, so a surveyed
  room is drawn whole from there with its walls splayed outwards: from the planner's 11.65 m the
  Saloon's walls reached twice the frame's half-height and the corners of its floor were outside
  it (a capture of 15 November 2026). The fitted view stands 19.37 m back. It is handed to
  `CameraRig` as the Grand Hall's own pose is (`defaultPose`), for as long as the survey is the
  room's; a portrait screen keeps the planner's interior angle. The rig opens the camera afresh
  when a room's pose changes, so the camera moves to this view at the step the surveyed room
  replaces the shell, also where a hand had already moved it while the survey loaded. While the
  shell stands (loading, failed) the opening is the planner's own. The pose is one object for as
  long as the room and the numbers of its data stand (`PlannerSurveyedRoom.tsx` keys it on the
  width, length and height, as the rig steadies its own dimensions): the editor sets a freshly
  read space on every configuration load, and an equal one must not open the camera afresh.
- **The frame is the canvas, not what a chrome leaves of it.** Both openings fit the room to the
  canvas the rig draws in. The HUD (`?chrome=hud`) ends the canvas where its shelf begins, so
  there the frame is the picture. The planner's default cockpit lays its two docks over the
  canvas's sides (on a window wider than 1200 px the left one reaches 272 px in from the edge and
  the right one 262 px), and neither a chosen pose nor the fit knows of them, as the Grand Hall's
  own opening does not. That cockpit is `editor/cockpit/PlannerCockpit.tsx`, whose shell has the
  class `reference-viewer` on a computer and which `EditorPage.tsx` mounts wherever no other
  chrome is asked for, by the address or by an earlier `?chrome=` choice the device remembers
  (`lib/planner-chrome-flag.ts`); an earlier version of this note called the docks the v2
  chrome's, which they are not.
  On its chosen view at 1536 by 704 the Saloon's box (12.19 m by 7.47 m, 5.5 m
  high) reaches about 74% of the frame's half-width, 197 px to 1339 px, against the 65% those
  docks leave: about 75 px of the room's left end and 65 px of its right stand behind a dock (76%
  against 60% at 1366 by 641, 80% against 72% at 1920 by 953). Each dock can be folded away
  (`ChromeFold.css`), and the room's end behind it is then clear. The chrome behind `?chrome=v2`
  (`planner-chrome/ChromeShell`) is another one: it lays its own panels over a room that fills
  the window, and can fold them away. Worked out on 28 November 2026 from the stylesheet
  (`ReferenceViewer.css`), the pose and the room's box. The Saloon has not been seen on a capture
  under the default cockpit, so neither the docks over its ends nor the room with them folded
  has been looked at. Fitting an opening to what the mounted chrome leaves clear is not done in
  this version.
- **Not wired to a surveyed room in this version:** the walls' Cut and Full control and a wall's
  click (the plain shell's), the section plane's cut, and the shell's metre grid on the floor.

**The fitted opening holds the room, and opens it small.** A capture of 16 November 2026 showed
the fitted opening ([Checks](#checks)): the whole room is in frame, and small in it. Worked out
from the pose on the Saloon's numbers, its floor's box spans about 37.5% of a 16:9 frame's width
(55.6% at 6:5, 28.6% at 21:9) and 66.9% of its height. The cause, in the order it matters (the
review of #444, SM2, whose arithmetic was run again for this note):

- **No wall is hidden from the opening.** The camera stands at (2.18, 19.67, -2.06), inside the
  outline (x from -6.10 to 6.10, z from -3.73 to 3.74), so it is in front of every wall's plane and
  every wall is drawn (`room-visibility.ts`) and counted in the fit. Leaving "the hidden near
  wall" out of the fit would change nothing: there is none.
- **The far wall's top binds the fit.** The far top corner of the drawn surfaces' box
  (-6.096, 5.515, 3.739) needs 19.37 m. The near top corner needs 18.41 m, and with the near
  walls' tops left out the fit still needs 19.37 m. The floor alone needs 14.69 m. (That corner
  is a corner of the box, which the outline does not reach; the review puts the real top points
  at about 19.14 m, so the box's overreach is small.)
- **Sight lines this near the vertical splay tall walls outwards.** The line of sight is 8.9
  degrees off vertical. From there the top of a 5.5 m wall lands far outside its foot in the
  frame, so holding the walls' tops is what pushes the camera back and shrinks the floor.

So the lever is the composition, not which walls are counted. The answer taken when the Saloon was
listed is a room's own opening view (above): a composition chosen on a render, more oblique and
nearer (13.0 m from its target), held to the room only where a window is too narrow for it.

**Still to decide** (the review of #444, SM4; nothing is changed for it yet, the Saloon listed
behind its switch):

- **Combined view.** The planner's default layer is Combined (`hybrid`, `stores/cockpit-store.ts`).
  The Grand Hall collapses it to its model (`sceneLayerMode` in `PlannerScene.tsx`); a surveyed room
  does not. Where a capture of the room is mounted as well (development builds, and production
  only through an allow-listed `?splatBundle=` cut), the opaque photographed walls and the capture
  are drawn over each other. Decide whether a drawn surveyed room collapses Combined to the model
  as the hall does, or test the two together on purpose.
- **A capture's failure note.** `RoomResolveCaption.tsx` puts the survey's caption ahead of the
  capture's, a capture's lasting failure note included. That note must not be masked by the
  survey's caption: it takes precedence, or sits beside it.

### A staged survey, in development builds

`?roomsBase=<public folder>&roomsRev=<revision>` (with `?rooms=surveyed`) stands in for the
registry's entry for whichever room is open, so a staged survey can be seen in the planner without
listing it. The folder's record must be that room's own. A revision left out is the registry's
where the folder is a listed room's, and 1 for any other; the two capture scripts
(`scripts/planner-lab.mjs`, `scripts/surveyed-room-lab.mjs`) send one only when they are given one,
so neither an address nor a script goes stale when a listed set is built again. Production builds
ignore both parameters (`plannerSurveyedRoomAsk` is handed `import.meta.env.DEV`). A staged survey stands in for the whole
entry, the opening view included: it names none, so a staged room opens on the planner's own
composition from further back, even where the room is listed with a view of its own.

`/dev/planner-lab` shows the planner's scene with a made-up space and no API; `?space=saloon` makes
that space Trades Hall's Saloon (`pages/planner-lab-rooms.ts`), so:

    /dev/planner-lab?space=saloon&rooms=surveyed

is the planner's scene with the listed Saloon, opening on its own view, and

    /dev/planner-lab?space=saloon&rooms=surveyed&roomsBase=/rooms/saloon/survey-2026-07-11&roomsRev=3

the same folder staged, opening on the planner's own composition.
`window.__plannerLab.ready()` is true once the survey is drawn with every photograph in or failed,
or has failed; `surveyedRoom()` returns its status (the failure's file and reason included);
`drawnBy()` says what draws the frames (below); `pose(position, target)` glides the planner's
camera. `scripts/planner-lab.mjs` captures it:

    node scripts/planner-lab.mjs --base http://127.0.0.1:5362 --out <folder> --frames 0 \
      --space saloon --roomsBase /rooms/saloon/survey-2026-07-11

writes the planner's opening view, a plan view and a view in from beyond each of the four sides,
and `summary-<profile>-<space>.json` beside them (the Grand Hall's is named by its mood; a room has
none applied). A room's summary says which survey was drawn: `roomsBase` and `roomsRev` as given
(null where one was left to the page; a revision given without a folder is never sent to the page
and is recorded as null), and `recordAskedFrom` and `recordAskedAt`, the folder and
the revision the page asked its record at, read from its request (the room page's script records
`recordAskedAt` the same way). It exits 1 if the page threw an uncaught error. The script asks for surveyed rooms
only with `--roomsBase`, so it captures a staged survey: its opening view is the planner's own
composition, not a listed room's chosen view.

## The `survey.json` contract (schema version 2)

`tools/surveyed-rooms` publishes `survey.json` beside a room's files (`roombuild/publish.py` writes
the record). The tools are in this repository since #442 and write version 2 from #452 on; before
#452 their publish step wrote version 1. `parseSurveyRecord` reads version 2 only and names every
fault it finds. Keys the web does not use are dropped.

| Key | Meaning | Checked |
| --- | --- | --- |
| `schemaVersion` | `2` | any other value is refused with one plain reason |
| `slug`, `revision`, `captured` | room slug, integer from 1, ISO date | shape |
| `room.name`, `room.venue`, `room.ceilingHeight` | name, venue slug, metres | shape; where the ceiling has no relief, `ceilingHeight` within 5 mm of the tallest wall's `height` |
| `room.outline` | wall-face corners in planner (x, z), counter-clockwise seen from above | at least 3 vertices, simple, wound the tools' way |
| `atlas.size`, `ppm`, `vRange`, `row` | the wall atlas's pixels, texels per metre, the heights a strip covers, a strip's height | shape; `row` within a texel of `(vRange[1] - vRange[0]) * ppm`, which is what ties `ppm` to the image |
| `atlas.files` | the atlas image at each size, **largest first** | at least one; each listed in `files`; order against byte counts |
| `walls[]` | `id`, `reliefId`, `length`, `height`, `kind`, `atlas` (the strip's top-left texel, width, height) | one per outline segment, in order; length within 2 mm of its segment; `height` no more than 5 mm above `atlas.vRange`'s top; strips inside the atlas, a row high, wide enough, not overlapping |
| `relief.container`, `file`, `order` | `"GHR1"`, the walls' relief file, its entry ids | `order` is exactly the walls' relief ids |
| `ceiling.extent` | `{ x: [x0, x1], z: [z0, z1] }` the ceiling photograph covers | increasing; holds the outline's bounding box, to within 5 mm |
| `ceiling.files` | the ceiling photograph at each size, **largest first** (may be empty) | listed in `files`; order against byte counts |
| `ceiling.relief` | optional: `file`, `id`, `reference` (the height depth is measured down from), `heightRange` | file listed in `files`; the relief's heights (`reference` minus depth) must lie in `heightRange` when it loads |
| `floor.extent` | `{ x: [x0, x1], z: [z0, z1] }` the floor photograph covers | increasing; holds the outline's bounding box, to within 5 mm |
| `floor.files` | the floor photograph at each size, **largest first** (may be empty) | listed in `files`; order against byte counts |
| `ceiling.orientation`, `floor.orientation` | optional statement of how the image lies | if present, must be `"columns planner +x, rows from planner +z"` |
| `things[]` | optional: what stands in the room and stays in it ([Things](#things-what-stands-in-a-room)). Each has `id`, `name`, `mesh` and `picture` (file names), `vertices`, `triangles`, `bounds` (`{ min, max }`, each an (x, y, z) in the room's frame: the mesh's own box) and `source` | a list where present (`null` is refused); `id` and `name` not empty, no `id` twice; `mesh` and `picture` plain file names, each listed in `files` and named by no other part of the record; `vertices` and `triangles` whole numbers from 1; `bounds` six finite numbers, `min` not above `max` on any axis, and the mesh's own box within 1 mm of it when it loads; `source` must be `"scan-mesh"`. A thing's `repair` is not read |
| `files` | every published file's `bytes` and `sha256` | every file the record points at is listed |

Version 2 adds to version 1, which the tools wrote before #452: `room`, each wall's `height` and
`kind`, `atlas.files`, the whole `floor` block and the largest-first rule. A version 1 record is
refused saying that the tools write version 2 from #452 on, what a version 1 record lacks, and that
the room must be built again with tools that include #452; it does not advise republishing, since
tools from before #452 would write version 1 again. The Saloon's is the first version 2 record
published: its set is in the web's public files and its room is listed in the registry.
The `things` block came later (29 November 2026) and did not change the version: the schema is
not strict, so a reader from before it drops the block and draws the room without its things,
and a record without the block reads exactly as it did.
Two things are assumptions the tools have yet to state, and the reader holds them:

- **The floor photograph's orientation.** The ceiling photograph has its columns along planner +x
  and its rows from planner +z (the image's top row is the extent's highest z; the tools' ceiling
  view has its up along planner +z). The floor photograph is assumed to lie the same way, as the
  Grand Hall's does (`floorUv`). Where a record states an `orientation`, it must be that one.
- **Largest first.** The record carries no pixel sizes, so the order of each image list is checked
  against the files' byte counts: a later image larger in bytes than the one before it is refused.

**The extents cover the outline.** The floor, and a ceiling without a relief, are the outline
itself wearing a photograph laid over its extent, so where the outline reached past the extent the
photograph's edge would be smeared over the rest (a floor photograph cropped to a room's main
rectangle, its bays left off). A record whose `ceiling.extent` or `floor.extent` does not hold the
outline's bounding box is refused, naming the extent and the axis. The tolerance is 5 mm
(`OVERHEAD_EXTENT_TOLERANCE`), and it is not slack to tighten: the ceiling's photograph covers the
box exactly, but the tools lay the floor's in whole texels of 1/120 m from the box's lowest x and
highest z, so a published `floor.extent` stops up to half a texel (4.17 mm) short of the other two
sides, or runs that far past them. An extent larger than the box is accepted.

**Heights.** A wall stands from the floor to its `height` and its strip covers `atlas.vRange`, so a
wall more than 5 mm (`HEIGHT_TOLERANCE`) taller than `vRange`'s top is refused. A ceiling without a
relief is drawn flat at `room.ceilingHeight`, so that height must be where the walls end: the
record is refused unless it is within 5 mm of the tallest wall's `height`, and when the walls'
reliefs have loaded the flat ceiling is held to their highest point the same way (a `geometry`
failure naming the walls' relief). Higher, a band of nothing would show above the walls; lower,
they would stand through it. Two things are left alone on purpose. A ceiling with a relief is drawn
from its measured heights (held to `heightRange`), and its room's `ceilingHeight` is only the
relief's reference: the tools' Robert Adam Room has a coffered ceiling whose field is 2.8 m under
walls that rise to 3.216 m into its panels. And a wall's relief is not held to that wall's own
`height`, because the tools mesh every wall's relief over the room's whole range of heights (a
0.594 m screen there gets a relief entry as tall as the tallest wall's); it is held to the strip's
heights, as before.

Frames follow the tools: metres, y up, origin at the centre of the floor; `u` runs left to right as
you face a wall from inside, so `u = 0` is at its segment's end vertex; depth is positive towards
the room. A wall relief's triangles run counter-clockwise seen from the room, a ceiling relief's
seen from below.

## Things: what stands in a room

A record may list `things`: what stands in a room and is to stay in it (the Saloon's grand piano,
its counter and the loudspeaker under the counter). Each is a cut from the scan's mesh, published
as two files of the set and listed in `files` like the rest: a mesh, `thing-<id>.bin`, and the one
picture that mesh wears, `thing-<id>.webp`. The reader takes both names from the record, as it does
every file's. This is the web's side of the contract. The tools' side is the things step
(`tools/surveyed-rooms/roombuild/things.py`; the tools' README says how a thing is cut, cleaned
and packed), and the Saloon's set is the first published with things: those three. The listing's
own test loads that folder through `loadSurveyedRoom`, so the three mesh files the tools wrote are
read by this reader and held to the record before the set ships. Their three pictures are held
with the rest of the set, by size and SHA-256; no test decodes one.

A thing's entry may carry `repair`: the tools' own account of what the step did to the scan's cut.
For the Saloon's counter that is a half mirrored, small holes closed and `legs`: how many thin legs
were rebuilt below its body, how many of the cut's triangles were taken for them (and how many of
those were cut at the legs' top and kept above it), and how many triangles and corners were added.
For its loudspeaker it is `rear`: the wall, the cut and the back; how many of its triangles
were cleared behind the cut, and how many of those were cut on it and kept before it; how many
sides its outline has there, how many of its ends were taken down to the floor, and how many joins
were made where the scan has two corners for one; how far the outline's corner that stands
furthest back does, seen from the middle of its foot (`kink`); where the outline stands; and how
many triangles and corners were added. The web reads none of it and drops it with the record's other
tool keys. A thing is drawn from its mesh and its picture, whatever made them. `repair` is in the
record so that anyone holding the set can tell what in a thing is the scan's and what is drawn.

**The mesh file** (`thing-mesh.ts`), little-endian throughout:

    "VTH1", u32 vertex count, u32 triangle count, u32 index width (2 or 4),
    f32[vertices x 3] positions, f32[vertices x 2] texture coordinates,
    indices (u16 or u32, three a triangle), padded to 4 bytes

Positions are planner (x, y, z) in metres, in the room's frame. Texture coordinates are (u, v)
into the picture with v up, the origin at its bottom-left, as three samples one. The file carries
no normals and promises no winding. `parseThingMesh` refuses, each time naming the file: another
magic; a header cut short; an index width other than 2 or 4; a length that is not exactly what
the header's counts make, padding included; counts other than the record's `vertices` and
`triangles`; a position or a texture coordinate that is not finite; and an index not below the
vertex count. The length is worked out in plain arithmetic, so no count is large enough to wrap
it, and nothing is read from a file whose length is wrong.

**How a thing is drawn.** One geometry and one draw each (`room-buffers.ts`): the positions and
texture coordinates as the parser handed them over (it copies them out of the file's bytes, and
the geometry then uses those arrays as they are, with no copy of its own), a 16-bit index where
the vertices allow, and vertex normals worked out from its triangles (three's
`computeVertexNormals`), which the scene pass's normal
output reads and nothing of the colour does. One unlit material each (`room-materials.ts`), the
same node graph for every thing: its picture times the room's `tint` and `exposure`, and never
the glow. It draws both sides ([the rules](#shared-with-the-grand-hall-and-not)). The meshes are
in the room's group, never culled and never selected (`SELECTION_PICK_IGNORED`), and a measuring
ray meets them, from either side. The camera's side takes nothing of a thing away
(`room-visibility.ts` is the walls' and the ceiling's rule): a thing stands inside the room.

**Its picture is one more photograph** (`room-photos.ts`): held to the size and the SHA-256 its
record lists, then decoded and uploaded with the photographs' own settings by the same loader
(`photo-loader.ts`), on a placeholder of its own until it arrives, and
published at one size, so a device that takes the smaller photographs takes the same picture. It
is counted in `SurveyedRoomModel`'s photograph progress. Whatever waits for a room's photographs
(the planner's caption, `window.__plannerLab.ready()`, `window.__roomLab.ready()`) therefore
waits for its things' pictures too. A picture that fails, or is not the file its record lists
(by its size, then by its SHA-256), leaves its thing in the plain tone and is named among the
failed photographs, with why.

**Its files are its own.** A thing's `mesh` and `picture` are each a file no other part of the
record names: not an image of the atlas, the ceiling or the floor, not a relief, not another
thing's mesh or picture, and not the same thing's other file. The tools' publish step refuses a
record that names one twice, and so does `parseSurveyRecord`: the fault is told at the thing's
own key (of two things that name one file, at the later's) and names the part that had the file
first.

**`bounds` is the mesh's own box, and the loader holds the mesh to it.** The tools write a
thing's `bounds` as its mesh file's own bounding box: the lowest and highest of the file's
float32 positions, as plain numbers. Nothing is drawn from it. When a mesh has parsed,
`loadThing` (`use-surveyed-room.ts`) works out the same box from the positions it read and
refuses the room where the two differ by more than 1 mm (`THING_BOUNDS_TOLERANCE`) at either end
of any axis: a `geometry` failure naming the mesh file, each axis that differs and by how much.
The two are the same values, so a sound build needs none of the millimetre; it is far more than
writing a number as text moves one, and far less than a mesh that stands somewhere else in the
room differs by. It is a check of where the mesh stands and no more: a mesh that fills the same
box (the right one mirrored within it, another of the same extent) passes it. That such a mesh
is not the published one is the SHA-256's to tell: the file is held to it before it is read
([Loading, and failing](#loading-and-failing)).

**Not held.** A thing is not held to the room's outline or its height: one published outside its
room, with bounds that say so, would be drawn there. And a thing is not in the opening view's
reckoning: the opening fits the room's walls and floor, as it did.

## Loading, and failing

An entry names its room (`slug`), its folder (`base`) and its `revision`. `useSurveyedRoom(entry)`
(or `loadSurveyedRoom`) fetches `survey.json`, the relief files and the mesh of each thing the
record lists, at the entry's revision, checks them and builds the surfaces. A thing is part of
the room: its mesh failing fails the load, as a relief's does, and the room is never shown
without it. Its state is `idle`, `loading` (files read
of files expected, the total unknown until the record says), `ready` or `failed`. There is no
fallback: a room either loads whole or fails with the file and one of these reasons, so a caller
can say that the surveyed room could not be loaded. The hook keeps nothing for an entry that has
left: its room is let go, and the same entry coming back loads afresh. Its second argument,
`attempt`, loads the same entry again when raised, which is how a failure is tried again.

| Reason | Meaning |
| --- | --- |
| `network`, `http` | the request never completed, or the server refused it (status kept) |
| `json`, `schema` | `survey.json` is not JSON, or not a usable record |
| `room` | the record is of another room than the entry names, or of a venue that is not Trades Hall |
| `revision` | the record's revision is not the one asked for |
| `format` | a relief file is not a GHR1 container, or holds other entries than the record names; a thing's mesh is not a VTH1 file, or not the mesh the record describes (`parseThingMesh`'s refusals) |
| `integrity` | a relief file, or a thing's mesh, is not the size the record lists for it, or has not the SHA-256 it lists |
| `geometry` | a surface cannot be built: a relief wound inside out, with no triangles, or reaching more than 5 mm (`RELIEF_BOUNDS_TOLERANCE`, the error the tools simplify to) outside what its record gives it (a wall's length and its strip's heights; a ceiling's extent and `heightRange`); or a flat ceiling more than 5 mm from the walls' tops. Also a thing's mesh, read whole, whose own box is more than 1 mm (`THING_BOUNDS_TOLERANCE`) from the record's `bounds` |
| `unexpected` | anything else, with its message. It is named as `survey.json`'s, since no file is known: a SHA-256 that could not be worked out on a page that has SubtleCrypto would end here |

A thing's mesh is held to its listed size, and then to its listed SHA-256, before it is read. So
one cut short on its way, a page served in a missing file's place, or a mesh of another build of
the set that kept its size is told as `integrity`: not the file that was published. A relief is
held the same way, before it is read: one of another build is told as that, and reported, whether
or not it would parse. Where the page cannot work out a SHA-256
(it has no SubtleCrypto, as outside a secure context) the size alone is held (`file-hash.ts`). A
record that names a file it does not list, with its size and its SHA-256, is refused when it is
read (`survey-record.ts`), so no file reaches the load unlisted. A
load stopped while a hash is worked out ends in the abort, never in a failure. A thing's mesh is
held to the record's `bounds` last, once it has parsed
([Things](#things-what-stands-in-a-room)).

The photographs, and the things' pictures with them, are loaded by the
component, not the hook: the room has its shape at once in a plain mid-grey (the record carries no
average colours) and takes each photograph as it arrives. Each is fetched and held to the size
and then to the SHA-256 its record lists before it is decoded (`photo-loader.ts`): one that is
not the picture that record was published with fails as a missing one does. Where the page
cannot work out a SHA-256 (it has no SubtleCrypto, as outside a secure context) the size alone
is held. `SurveyedRoomModel` reports photographs
settled of photographs expected, and names the ones that failed, each with why in its loader's own
words (`failures`: for a log or a developer, never shown to a planner; the planner's store keeps
them and the development page prints them); a failed photograph leaves its
surface, or its thing, in the plain tone and is never counted as loaded. Photographs still in flight when the room
or the size changes are stopped, not left to download and decode for nothing. A device takes the first image of each
list at full quality and the second otherwise (`roomPhotoFile`; phones and software rasterisers
take the second, as `hall-finish.ts` decides for the hall).

**A refusal is also reported.** A relief, a mesh or a picture that was served and is not the size,
or has not the SHA-256, its record lists is the reader working, and a fault somewhere else: the
deployed set and its record disagree, or a cache paired a file of one build with the record of
another. The planner draws the room without the file, or plain, and says so in its caption, which
reaches only the person at the page. So a refusal is also sent as a warning through the app's
failure reports (`reportRefusedFile` in `file-hash.ts`; the kind `survey-file-refused` in
`observability/failure-reports.ts`): once per address per page load, tagged with the file's name,
which of the two it failed (`size` or `hash`), what was found, what the record lists and the
address asked. All of it is the published set's own, and nothing of the person at the page; the
event scrubber leaves those tags as they are.

What a report does not say. A room's reliefs and meshes load together and one failing stops the
others (above), so of two wrong files in one load only the first to be refused is reported: the
other is stopped before it is judged. A report therefore means that the set served is not the one
its record lists, and the whole set is then checked against its record, not the named file alone.
Each picture loads on its own, so each one refused is reported. Nothing but a refusal is
reported: not a file that could not be fetched or decoded (on a phone that is the network), and
not one the server answers with an error status. Production has no page to send in a missing
file's place (`vercel.json` rewrites named routes only), so a file missing from a deploy is an
`http` failure there and is not reported; `room-registry-files.test.ts` holds every listed file
to its record before a deploy, and nothing watches production for it afterwards.

## Shared with the Grand Hall, and not

Shared, because they were already room-neutral:

- `lib/target-safe-mrt.ts`, the scene pass's outputs and `lib/pipeline-retention.ts` (rules below);
- `lib/raycast-gate.ts` (`SELECTION_PICK_IGNORED`: the room is never selected, while measuring rays
  still meet its walls);
- `lib/native-precompile.ts` and `lib/native-frame-composer.ts` (the room's pipelines are compiled
  before the scene pass first draws them);
- `grand-hall/hall-finish.ts` (`useHallFinish`: which photograph size a device takes);
- `components/shared/Activity.tsx` for every visible loading state.

Not shared: `hall-spec.ts` and everything that reads it (the hall's atlas layout, relief parser,
wall builder, doors, section, light bake, detail tiles, moods, sky). The GHR1 format is the same
file format, read here by a parser that takes any ids.

Rules the room's materials keep for the planner's pipeline:

- **Front faces only, except a thing.** The room's own surfaces draw front faces alone, which is
  what lets a camera outside the room look in. A thing's material draws both sides, the one
  exception: a thing is a cut from the scan's mesh, not a closed solid. It is open wherever the
  cut ran or the scan held nothing, and its file promises no winding, so with front faces alone a
  camera that came round to the back of a face would see through it to the room. It stands
  inside the room, where nothing needs to be seen past it. Three turns the scene pass's normal
  on a back face for such a material; nothing of the colour reads a normal or which way a face
  looks.
- **No outputs of their own.** They are opaque surfaces, so the scene pass's own outputs are right
  for them, as for the hall's photographed walls, which set no `mrtNode` either: the view normal
  with an occlusion weight of 1, and their motion. The geometry carries normals for that (a
  thing's are worked out when its geometry is made).
  `targetSafeMrt` is for a material whose outputs must differ from the pass's (a pane, a light).
- **Nothing of a room in the shader.** The materials are built from the same nodes for every room,
  with the room in attributes, uniforms and textures, so every room compiles to the same shader
  text and shares its pipelines, which the planner keeps for the renderer's life. Every thing's
  material is one graph too, with the thing in its picture alone: they have one name
  (`THING_MATERIAL_NAME`), and a thing's id is on its mesh.
- **Placeholders are made as the photographs will be** (filtered, sRGB), so swapping a photograph in
  compiles nothing. A nearest-filtered placeholder would be bound without a sampler.

## What version 1 leaves out

On purpose: the walls' 2 mm detail tiles, relighting by baked light channels (so no moods beyond
the grade), wall bodies and section cut lines, light fittings, doors, the sun and sky and walk mode. Also not done: average-colour placeholders
(the record would need to carry them), and removing ambient occlusion from glowing glass (the
pass's occlusion weight is 1 on every room surface, as on the hall's photographed glazing).

## Checking a room on the development page

`/dev/surveyed-room` (development builds only) draws one room from a public folder, through the
planner's own pipeline for the device:

    /dev/surveyed-room?base=/rooms/saloon/survey-2026-07-11&r=3

- `base` is the survey's folder under `packages/web/public`, `r` its revision (left out: the
  registry's where the folder is a listed room's, else 1).
  The room the folder should hold is `slug`, or where that is left out the room a folder under
  `/rooms/<room>/` is filed under; a folder holding another room's survey is refused.
- `photos=half` or `photos=full` takes that size of the photographs whatever the device.
- `render=phone|tablet|desktop|office|off` chooses the pipeline's profile (`off` draws plainly);
  `pipeline=ao` shows the occlusion alone.
- Buttons pose the camera: overview, plan, eye, ceiling, floor, and one per wall, which faces that
  wall square on from inside (the way to check a strip's place and orientation). Sliders set the
  exposure and the glass's glow.
- While files load, the shared Activity status counts them. A room that cannot be loaded says so
  with the file and the reason; a photograph that fails is named at the foot of the page, with why.
- `window.__roomLab` is the bridge for captures: `ready()`, `status()`, `setPose(wall id | name | wall index |
  { position, target, fov })` (a wall's exact id wins over a name or digits), `exposure()`, `setExposure(n)`, `setGlow(n)`.
- `status().drawnBy` (and `window.__plannerLab.drawnBy()` on the planner's lab) is what draws the
  frames: `{ backend: "webgpu" | "webgl2", gpu }`, read from the renderer the canvas made
  (`nativeDrawingBackend` in `lib/native-renderer.ts`), null until that renderer's backend can
  draw. A WebGPU backend counts only once it holds its device, since three starts a renderer on
  one and swaps in WebGL2 where no device can be had.

`packages/web/scripts/surveyed-room-lab.mjs` opens the page headless on this machine's GPU, waits
for `ready` (or reports why the room failed), sets each pose and writes a PNG:

    node scripts/surveyed-room-lab.mjs --room /rooms/saloon/survey-2026-07-11 --poses overview,plan,eye,walls

Its summary (and `planner-lab.mjs`'s) records `drawnBy` as the page reports it, the backend again
beside each capture (a renderer that replaced the first after a lost device may draw with another),
the page's uncaught errors and every console error and warning. It asks for no adapter of its own:
an adapter the script could get says only that WebGPU could be had, whatever drew the room.

Both summaries also carry `commit` and `uncommittedPaths`: the commit of the checkout the script is
in and how many of its paths differ from it (`git rev-parse HEAD`, `git status --porcelain`), so
evidence quoted for a commit rests on the record and shows when the tree was not clean. A staged
survey folder that is not committed counts as one such path. That is the tree a dev server started
from the same checkout serves; a capture of a server started from another checkout (`--base`) is
not of it, and the scripts cannot tell.

## Checks

- `__tests__/survey-record.test.ts`: the contract and every refusal. For `things`: the block read
  with its files and nothing else of the record changed, a record without it read exactly as
  before, an empty list, `repair` dropped whatever it holds, and each refusal (`things: null`, a
  file missing from `files` or named with a folder, a file another part of the record names too
  (two things sharing a mesh, two sharing a picture, a picture that is the walls' atlas image, a
  mesh that is the walls' relief, a thing whose mesh and picture are one name), an id twice or
  empty, counts that are not whole numbers from 1, bounds that are not six finite numbers, by an
  object and by JSON's `1e999`, bounds that end below where they start, another `source`).
- `__tests__/thing-mesh.test.ts`: a VTH1 file written field by field by the fixture
  (`fixtures/thing-file.ts`) and read back element for element; 16- and 32-bit indices, the two
  bytes of padding an odd count of 16-bit triangles leaves, an index only 32 bits hold; arrays
  that are the reader's own copies; and every refusal by the file's name: another magic (a
  relief's, a page's), a header cut short, an index width of 3 and of 8, a file cut short,
  without its padding and with bytes past its end, counts its length does not bear out (the
  largest 32 bits hold included), an index past the vertices, a position and a texture
  coordinate that are not finite, and counts other than the record's.
- `__tests__/room-geometry.test.ts`: winding (every flat wall's triangles face the room, a step
  along their front is inside the outline; the ceiling faces down; the floor up), bounds, the
  non-convex floor's area against the outline's, texture coordinates at known corners, the
  fallbacks, the ear clipping on six shapes, and the refusal of a relief wound inside out. On real
  data: the Grand Hall's shipped `walls-relief.bin` through a record equivalent to the hall stands
  every one of its 17,913 vertices where `wallPoint` does, with `wallAtlasUv`'s coordinates; each
  wall's relief covers its rectangle once seen along its normal; and against the hall's own wall
  builder, every vertex the hall kept from the file has a twin here with the same atlas coordinate,
  and every triangle it kept whole is one of this path's, wound the same way. Not comparable: what
  the hall cuts out of its doorways and the points those cuts add, the hall's ceiling (built from
  its specification, not a relief) and its drawn floor.
- `__tests__/use-surveyed-room.test.ts`: each failure as its typed state, abort, progress, a change
  of entry, with stubbed fetches (and the hall's shipped relief at its real size). With things:
  each mesh fetched after the reliefs at the entry's revision and counted in (5 files for the
  fixture's two), the things handed over in the record's order, an empty list asking for
  nothing more, and a mesh's failures by its name: missing, never answered, cut short or a page
  in its place or another listed size, another file of the listed size or another SHA-256 listed
  (`integrity`), the file the record lists being no mesh, a vertex
  that is not a number or other counts than the record's (`format`), its own box 5 mm from the
  record's `bounds` at the high end of an axis or at the low end, or 1.1 mm from them, or another
  mesh of the same counts standing elsewhere (`geometry`, each axis named with how far apart);
  bounds 0.1 mm and 0.9 mm off loading; a missing mesh failing the load whole and stopping the
  files still on their way; and the hook holding the room back until the last mesh has come.
  Also: a page served in a relief's place refused by its size before any parser reads it, a
  file of a relief's listed size that is no relief refused by its SHA-256 before any parser reads
  it, and a relief of another build, with every entry and the listed size, refused by its SHA-256;
  on a page that cannot hash, a file held to its size alone (one cut short refused and reported,
  one of the listed size told by its parser and not reported), and the room loading; a load stopped while a hash is worked out ending in the abort; and what is reported: a
  mesh or a relief refused for its size or its SHA-256, with both values and the address asked,
  and no failure of another kind (not found, never answered, no mesh).
- `__tests__/room-photos.test.ts`, `__tests__/SurveyedRoomModel.test.tsx`: the size a device takes,
  the size and the SHA-256 each photograph is held to (the record's own, or none where it lists
  none), the decode's options, the swap, progress, why a photograph failed in its loader's words
  (an error's message, plain words as they are, and one that says nothing told as that), the
  selection marker, and that every geometry,
  material, texture and bitmap is freed once when the room changes or the component unmounts.
  For things: their pictures named after the surfaces' photographs at their one size, loaded by
  the same loader with the same options and texture settings, each on a placeholder of its own
  and apart from a surface's whatever the thing's id; in the model, a mesh a thing in the room's
  group from its arrays as read (normals worked out, a 16-bit index, both sides, never culled),
  the index's width at its boundary (`thingBufferGeometry` called on its own: 16 bits for a mesh
  of 65,535 vertices, the mesh's own 32-bit array for one of 65,536, whose last is 0xFFFF),
  out of the selection pick while a ray meets it from either side, its picture counted with the
  photographs and named when it fails, with why, the thing left in the plain tone, graded by exposure
  and tint and never by the glow, everything of it freed once on unmount and when the room
  changes (down to a room with no things), and the compile asked for again when the materials
  are made again.
- `__tests__/photo-loader.test.ts`: the loader itself, its fetch and its decode stood in for: a
  picture of the listed size fetched from its own address, stoppably, and decoded with the
  caller's options and no colour conversion; one larger or smaller refused and never decoded, the
  counter's newer picture sent to a page that holds revision 1's record among them; no size held
  where the record lists none, and a picture listed as empty taken only when it is; other bytes
  of the listed size refused by their SHA-256, undecoded; a hash held where no size is listed and
  none worked out where none is listed; the size alone held on a page that cannot hash, its bytes
  not read out of its blob; a load stopped while its hash is worked out never decoded, and where
  its bytes are not the listed ones neither refused nor reported; one stopped while its body is
  still being read, whose body is not the listed size, neither refused nor reported; what is reported (a picture refused for its
  size or its SHA-256, with both values and the address asked) and what is not (one that could not
  be fetched, was not found or could not be decoded); what a server
  sends in place of a picture it does not have refused; a fetch or a decode that fails said so;
  and the requests in flight stopped by `abort`, with a new one taken afterwards.
- `observability/__tests__/failure-reports.test.ts`: a kind of report that is told apart by
  something (a refused file, by its address) is sent once per page for each, and what tells them
  apart is not sent.
- `src/__tests__/sentry.test.ts` ("lets a refused survey file's report through whole"): such a
  report passes the event scrubber with its tags as sent, two SHA-256 in hex and the address asked.
- `__tests__/room-materials.test.ts`: three r186's own WGSL builder run on each material without a
  device, for the canvas, the planner's scene pass (colour, normal with weight 1, motion), a
  tablet's pass and a snapshot's unnamed target; the same text for two rooms; the same text before
  and after a photograph replaces its placeholder. A thing's material: both sides drawn while
  the room's surfaces keep to front faces; its own picture in one unbiased sample; exposure and
  tint read and never the glow; on the canvas no normal among the attributes and nothing asked
  of which way a face looks, in the scene pass the normal turned on a back face (the
  `front_facing` builtin, which a front-faces material never asks for); and the same text for
  every thing of every room.

The Saloon's published set holds three things: `room-registry-files.test.ts` counts its 304 files
and loads it through the planner's own load. What only a render can prove of them: that both
sides draw under WebGPU and under the WebGL2 fallback, the picture's orientation on its mesh (v
up), the normal and occlusion on a two-sided mesh in the scene pass, and how a thing reads beside
the photographed floor it stands on. Under WebGPU they have been seen in the planner's scene (3
December 2026, below): both sides draw and the pictures sit the right way up. Under the WebGL2
fallback they have been seen too, the same day, and draw the same.

Seen rendered, 14 November 2026: the Saloon's first build, staged and not yet published, on the
development page in headless Chrome on an NVIDIA RTX 4090. The room reached ready with 3 of 3
photographs and no uncaught page errors; every wall's strip was on its wall and its lettering read
the right way round; the floor's hearth lay at the fireplace and its bays at the windows; and the
walls were culled from outside. That capture's summary shows that a WebGPU adapter could be had on
the machine, not which backend drew the frames, and it kept no console errors or warnings: the
script recorded neither until 16 November. A capture taken since says both.

Seen rendered, 3 December 2026: the Saloon as listed, from its published set, in the planner's
own scene (`/dev/planner-lab`) on the development server under the product's host name, in
headless Chrome on the same machine, three ways. Drawn by WebGPU at 1536 by 704: the opening view
and thirteen poses. Drawn by WebGL2, the page given no secure context and so no WebGPU: the
opening view, the counter straight on with the loudspeaker under it, and the piano from near. On a
phone's portrait screen (412 by 915 at 2.625, touch, a phone's user agent, the phone render
profile; WebGPU): the room opened at the planner's interior angle, and the same two poses. Each
time the three things were in the scene (2,129, 1,062 and 222 triangles) and no load gave a
console or page error. The WebGL2 frames differ from the WebGPU frames of the same three poses by
0.2 to 0.3 in 255 on average, and by more than 8 in under half a per cent of their pixels. What
those frames show of the things from close by is said in [In the planner](#in-the-planner), above.

Seen rendered again that day, from the set with the counter's legs rebuilt (revision 2), the same
way under WebGPU at 1536 by 704: the opening view and eight poses of the counter. The room reached
ready with 6 of 6 photographs, the three things were in the scene (2,129, 1,306 and 222
triangles), and no load gave a console or page error. From the front, obliquely from about three
metres and from across the room the counter's six legs read as plain tapered legs standing on
the floor, where the scan's own had read as ragged shells from the oblique view; they are a
little lighter and flatter than the body above them. From 35 cm above the floor the counter's
underside is open and rough, as before.

Seen rendered, 7 December 2026, from the set built again for the legs' review push and through
the photograph loader, the same way: under WebGPU at 1536 by 704 the opening view and eleven poses
of the counter; under WebGL2, and on a phone's portrait screen, the opening view, the counter
straight on and the piano from near. Each time the room reached ready with 6 of 6 photographs,
the three things were in the scene (2,129, 1,268 and 222 triangles), and no load gave a console
or page error. Against the frames of 3 December, counted in blocks of 24 pixels square in which
40 or more pixels differ by more than 24 in 255, the counter is the same from across the room.
From standing height one block differs straight on and two obliquely, each at the top of an
outer front leg, where the scan's own stepped piece no longer stands beside the rebuilt leg.
From near the floor four to fifteen differ, at the tops of the legs and along the end panel's
foot beside each outer front leg ([In the planner](#in-the-planner), above). Both refusals were
seen too. Served the counter's picture at another size than its record lists, and served one of
the listed size with one byte changed, the page each time counted 1 of 6 photographs failed and
drew the counter in the plain tone, the rest of the room as it is. And the fallback: given no
secure context, the page cannot work out a hash, holds the size alone, and loaded that same
changed picture.

- `__tests__/room-visibility.test.ts`: the rule as plain logic, on a box, an L, a stepped side and
  the Saloon's outline: each side from outside, a corner, a camera on a plane and a millimetre
  behind it, a bay's returns with and without their neighbours, inside a bay, the ceiling, and the
  packing of the drawn walls' indices.
- `__tests__/room-sight.test.ts`: writes only on a change of side, says when the camera has moved
  on since, reads the camera in the room's own frame; the buffers' draw ranges, the index's upload,
  and that a wall or ceiling not drawn is not met by a ray.
- `__tests__/SurveyedRoomModel.test.tsx` also drives real frames: the ranges follow the camera, a
  camera moved after the room's turn gets exactly one more frame, and a ceiling taken away is not
  drawn at all (its mesh is not visible, its draw range stays empty so a ray still passes, and a
  room that takes another's place does not inherit a hidden ceiling).
- `__tests__/use-planner-surveyed-room.test.ts`: the seam and, through its loader, the room's
  code. The switch, the registry's injectable table, the staged folder (its revision, where left
  out, the registry's for a listed room's own folder and 1 for any other) and that a production
  build ignores it. Where no survey is asked for, nothing is: the code's import is not called, no venue
  is read, nothing is fetched or said. Where one is: the room is said to be arriving in the pass
  that asks; a download of the code that comes late (nothing is read, fetched or drawn until it
  has, then the room loads), one that is rejected and one that comes back with nothing (both end
  as the survey's failure with the reason kept, nothing mounted, and the next room asks again);
  the venue still being read, another's and unreadable; a survey that fails; another room's
  survey; one opening pose for as long as the room and its data's numbers stand and a new one
  when they change; a room handed back for an earlier request never drawn; the caption's words;
  and why a photograph failed, kept in the planner's store as the drawn room reports it.
  Also the room's own chosen view, handed over as a pose for each window where its entry names one,
  and the listed Saloon loaded from the registry where the switch is on.
- `__tests__/room-registry.test.ts`, `__tests__/room-lab.test.ts`: the table and the switch, with
  the revision a folder is listed at (the registry's for a listed room's own folder, none for one
  beside or under it); and the development page's query, where a revision given is taken as given
  whatever the registry lists, one left out is the registry's, and 1 for a folder the registry
  does not list, and its poses.
- `__tests__/room-opening-view.test.ts`: the opening view against three's own camera: the
  planner's own opening does not hold the Saloon as surveyed; the fitted one keeps the planner's
  target and line of sight and holds every corner of the room's drawn box inside the margin at
  6:5, 3:2, 16:9 and 21:9; it is held at the camera's limit, is never nearer than the planner's
  own, and follows a wall's relief. A room's own chosen view: exactly the pose chosen on the window
  it was chosen on, at 16:9 and at 21:9; at 6:5 and 3:2 further back along the same line, every
  corner of the room's drawn box inside the margin and the binding one on it; never nearer than the
  pose; held at the camera's limit; and an entry without a view keeps the planner's composition.
- `__tests__/room-registry-files.test.ts`: every listed entry against its folder on disk (above,
  [In the planner](#in-the-planner)), and that the check refuses, in memory, a set without its
  record, a missing tile or index, a file the record does not list, a partial file, a changed file
  of the same size, an entry of another revision or room, and a listed JSON file whose line ends
  were changed to CRLF (the folder is byte-exact in git, so a checkout holds the index as
  published, and the test says so first). It also loads the listed Saloon
  whole through `loadSurveyedRoom` from its folder on a page that can hash, counts a SHA-256
  worked out for each relief and each mesh, holds its three things as loaded to the record
  (their order, counts and pictures) and to the room (nothing of one under the floor, its lowest
  corner within 2 cm of it), and holds its chosen view to the room as built: the pose itself at
  1536 by 704, and the room in frame at 6:5.
- `components/__tests__/CameraRig.damping.test.tsx` ("a room's own opening framing"): an opening
  given as a function is asked for the window's own shape, once for each shape, and again on a
  resize while the camera has not moved; a portrait window never asks it; a view a hand has moved
  is kept across a resize; and a fixed pose, as the Grand Hall's, is put exactly where it says on
  every landscape window.
- `lib/__tests__/native-drawing-backend.test.ts`: what a capture's summary says drew the frames:
  WebGPU only once the backend holds its device, WebGL2 where the renderer fell back, each named by
  its own device or context, and nothing for a renderer that is not the native one.
- `editor/__tests__/PlannerScene.surveyed-room.test.tsx`: in the manner of `PlannerScene.test.tsx`,
  what the scene draws: the shell exactly as today with the switch off or no survey, the shell
  until ready and the surveyed room after, the shell and the note on failure, another venue's room,
  a production build, the Grand Hall left alone, a history preview; and the opening pose the camera
  rig is handed: none while the shell stands, the fitted one (one object through re-renders, and
  through the room's space being set again as an equal object) once the surveyed room is drawn,
  the hall's own for the hall, and for the listed Saloon its own chosen view as a pose for each
  window. Also the code's download as the scene sees it: not asked for
  without a survey; while it is on its way the shell stands and the room is said to be arriving;
  if it fails the shell stands, the canvas is still the scene's and the caption says so.
- `src/__tests__/bundle-splitting.test.ts` (its last section): from the planner's page, static
  imports reach only the seam's three files of this folder, and nothing of it from the app's
  entry; the code's one dynamic import is in the seam and nowhere else, behind `React.lazy`; the
  scene names nothing of this folder but the seam; and the code takes nothing of the seam's files
  at run time.

Seen in the planner's scene, twice. A capture of the staged Saloon through `planner-lab.mjs` on
15 November 2026, taken before the opening view was fitted, is where the opening's fault was seen.
A capture on 16 November 2026 (17:52 UTC, on the RTX 4090; of commit 7fae2dc2 by the lane's note,
since the summaries of that day carried no commit) showed the fitted opening: the room holds, every
wall and the floor in frame, but small, its floor's box about 37.5% of a 16:9 frame's width
([why, and what would change it](#in-the-planner)). Nothing else of that capture is recorded here
yet. What only a render can prove of the mount: that the
near walls and ceiling go with nothing of them left floating from the planner's opening view, a
plan view and each side; how a wall's pop reads during an orbit; that the index's upload under
WebGPU draws the right walls (three's change detection and `writeBuffer` path were read, not run);
the swap from the shell on parchment to the room in its dark surround; the furniture under the
Neutral curve with the plain rig; and the caption in place.

What only a render can prove, and has not been proven on a device: the placeholder's swap,
disposal after a device loss, the WebGL2 fallback beyond that one desktop sitting, the normal and motion targets as the passes
read them (`?pipeline=ao`), and the edge-on softening's look near a strip's edge. A face softened by 2.5 to 4 mip levels reads
texels 6 to 16 base texels wide (twice that across a bilinear pair), and a strip's gutter is 8. In
the Saloon's staged atlas each strip's edge is repeated 4 texels into the gutter with its own
alpha (opaque where the edge is wall), so a gutter does not itself read as glass; but such a face
within about 16 texels (8 cm) of its strip's edge blends in the neighbouring strip, its glass
included. At the default grade glass and wall are drawn alike, so only the colour could show.
