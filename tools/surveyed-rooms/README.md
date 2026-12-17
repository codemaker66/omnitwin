# Surveyed rooms

Each room drawn as surveyed has one config, `<slug>.room.json`. It records where the room sits
in the scan, its measured outline, openings, ceiling, floor, columns and fittings, what was
edited out of the scan, and how the survey renders it. `room.schema.json` defines it. The survey
build (`build-room.py`) reads every room fact from the config; the Grand Hall's config,
`grand-hall.room.json`, carries exactly the values the Grand Hall is built from today, and
`prove-grand-hall.py` and `prove-build-identity.py` check that against the files that hold them.

| File | What it is |
| --- | --- |
| `room.schema.json` | JSON Schema (Draft 2020-12) for a room config |
| `grand-hall.room.json` | the Grand Hall, as built in `tools/grand-hall-survey` and `hall-spec.ts` |
| `saloon.room.json` | the Saloon, measured from the twin (T-662) |
| `roomlib.py` | frames, wall geometry and view generation (standard library only) |
| `room-views.py` | writes a room's `views-walls.json` and `views-ceiling.json` for `render.mjs` |
| `check_room.py` | validates a config against the schema, then checks its geometry |
| `prove-grand-hall.py` | the proof that the Grand Hall's config carries today's values |
| `build-room.py`, `build-room.sh` | the survey build for any room, from its config |
| `roombuild/` | the build's steps (one process per step, as `build.sh` runs one script) |
| `render-depth-room.mjs` | depth cubemaps for the config's stations (`render-depth.mjs` with a station list) |
| `relief-mesh-room.mjs` | meshes depth maps into a GHR1 file from a job file (`relief-mesh.mjs` with its constants moved out) |
| `nodemods.mjs` | resolves meshoptimizer as `modules.mjs` does (`SURVEYED_ROOMS_NODE_ROOT` borrows another checkout's: gate B22) |
| `prove-build-identity.py` | the Grand Hall's build identity: a static proof, a tree comparison, digests, a self-test |
| `measure/saloon/` | the scripts that measured the Saloon (`32_glass_split.py`: where its glass changes plane) |
| `measure/walls/` | measures of a finished build's wall photographs, for judging a change to how the walls are coloured on a real room: `compare_builds.py` (two builds, on the texels whose station changed: as rates, and as pairs that turned worse, turned better or stayed, by texel and by connected patch, beside the same count on clean texels), `doubtful_rules.py` (the rules for a doubtful view, each view against its own station's clean wall), `raw_bar_chance.py` (how often `compare_builds.py`'s per-wall tests, read raw, would name some wall by chance on their own patch counts), `changed_crops.py` (where two builds' walls differ, to be looked at), `unlike_reference_crops.py` (the texels one build gives a station that is neither an earlier build's nor a reference build's, cut out cluster by cluster to be looked at), `three_way.py` (three builds side by side at named places, from the atlas or the walls step's photographs), `forecast_labels.py` (the labels step as coded, run on a build's saved statistics: a forecast of a build's labels before it is built), `labels_diff.py` (where two builds label a texel differently, by kind, whether that is as forecast, and with `--photographs` whether a wall labelled the same in both has the same photograph files, array for array), `former_holes.py` (a view against the atlas step's fill, for texels a build left without a station), `stations_in_box.py` (which stations coloured a box of a wall in two builds), `patch_seams.py` (one build's patches replayed with the atlas step's own patch function: for each feathered edge of each patch, how much of what lies beneath it is the photograph of a thing that stood before the wall, or the atlas step's fill of a place no station coloured, when the patch was laid and with every patch applied). They take the builds' work folders; no scan data is kept with them |
| `tests/` | T0 static, T1 units, T2 the mini Grand Hall (old scripts against new steps), T3 an analytic room, T4 the gates neither opens |
| `.gitattributes` | keeps the configs, the schema and the shell scripts LF on every checkout |

`roomlib.py`, `room-views.py`, `check_room.py` and `prove-grand-hall.py` run under
`python -X utf8 -I` with the standard library only. The build and its proofs need numpy and
Pillow (with WebP), and Node 22 with the workspace installed for the depth, surface and relief
steps.

## Frames and conventions

- **E57**: the capture's frame, metres, Z up. Stations, the mesh and every `...E57` field use it.
- **Planner**: metres, y up, origin at the centre of the room's floor, floor at y = 0. Outlines,
  fittings and openings' heights use it.
- **`transform`** maps E57 to planner. With `X' = X − centre[0]` and `Y' = Y − centre[1]`:

  | `quarterTurns` | x | z |
  | --- | --- | --- |
  | 0 | X′ | −Y′ |
  | 1 | −Y′ | −X′ |
  | 2 | −X′ | Y′ |
  | 3 | Y′ | X′ |

  and `y = Z − floorZ`. Every row is a proper rotation; each quarter turn is a turn about +y,
  counter-clockwise seen from above. The Grand Hall is 2 (`x = 8.795 − X`, `z = Y + 4.963`);
  the Saloon is 1 (`x = 7.565 − Y`, `z = −2.065 − X`).
- **Outline**: `walls.vertices` are the wall-face corners in planner (x, z), counter-clockwise
  seen from above (from +x towards −z). Segment i runs from vertex i to vertex i + 1, the last
  closing the loop, with the room on its left. Each segment has an id, a height and a kind
  (`solid`, `partition`, `screen`, `open`); a curved wall gives its `sagitta`. Vertex i is the
  right end (u = length) of segment i and the left end (u = 0) of segment i − 1; a vertex where
  the outline steps out of the room (into a bay) is reflex (`roomlib.corner_convex`).
- **Along a wall**: u runs left to right as you face the wall from inside. So u = 0 is at the
  segment's end vertex. v is height above the floor. Openings and edits use (u, v).
- **Openings**: `kind` is what fills the hole (`door`, `window`, `arch` = nothing), `headShape`
  its top (`square`, `semicircular`, `segmental` with `headRise`), and `head` the top of a square
  opening or the springing of an arch. The web's `arched-window` is a window with a semicircular
  head. Give the centre as `centre` (u) or `centreE57` (projected onto the wall). `glazing` is
  one of `clear`, `frosted-lower`, `stained-backlit`, `sheer` or `none`.
- **Glass**: `opening.glass` is the glazing as measured behind the face opening, centred on it:
  `width`, `sill`, `head`, `headShape` (and `headRise`), `planes` from the bottom up (`depth`
  behind the wall face; every plane but the last gives `below`, where the next takes over),
  `bars` (height bands that are frame, a transom) and `frostedBelow`. Clear glazing is found by
  the old colour test, so the build refuses a glass block on a clear window (it would be
  ignored); the other classes are masked from it. A surface within 0.05 m of any of the
  opening's planes counts as glass (so a plane change placed a little off cannot hole the mask),
  and the plane the config gives each row sets the relief's depth. The windows step then checks
  the config against the scan: where the rows change plane (to 0.03 m) and how deep each plane
  is (to 0.03 m). A disagreement is recorded in `build/glass.json` and `survey.json`, and
  publishing refuses it. Sheer glass is not checked (the scan sees the sheer).
- **Edits** that follow an opening name it: `{"opening": "door-end", "offset": -0.54}` is that
  opening's centre less 0.54 m; `{"openingDelta": [a, b]}` is centre(b) − centre(a). A patch
  `shift`s from u + by, `mirror`s about u = about, or `copy`s from another wall
  (`from: {wall, u, mirror}`, as wide as the target). A `recess` changes the relief only; the
  build refuses one that also names `photo`. A `behind` edit says that what the elevation shows
  in its rectangle stood before the wall when it was scanned (an open door's leaf, a plant): the
  wall there is put back at its own depth before the photographs are chosen, each row `like` the
  strip of wall just beyond the rectangle on its `left` or `right`, or all at one `depth` (gate
  B26). End the rectangle at the thing's own edge: every texel in it that stands more than 6 cm
  before its row's depth is moved, wall included, and a row whose strip lies in an opening borrows
  its depth from the rows above or below it, which a rail in that row may stand well before. Use
  a patch where the wall behind was seen by no station (a dado behind a sideboard) and
  another stretch of wall can stand in for it; use `behind` where it was seen past the thing and
  nothing else can stand in (lettering). A patch's photograph is feathered inward over
  `survey.atlas.featherTexels` (its relief is copied whole), so the outer band of every patch still
  shows what lies beneath it. End a patch that much past what it covers, on wall the stations saw;
  and where two patches meet, run the one applied first on under the other, or what lies beneath
  shows between them (a wall's own patches are applied in the order listed, then the copies from
  other walls; `"applies": ["photo"]` runs a photograph on without its relief). What lies beneath
  may be a place no station saw, which the atlas fills from whatever lies round it:
  `measure/walls/patch_seams.py` counts what a finished build's seams lie on.
- **Things** (`things`, optional): what stands in the room and stays in its picture (a piano, a
  sideboard), cut from the scan's own mesh by the things step and published beside the survey as
  `thing-<id>.bin` and `thing-<id>.webp`. They are not `freeStanding`, which is for modelled solids
  (columns). A thing is what lies in every one of its `walls`' boxes (`u` along the wall, `d`
  before its plane) and in its height range `y`, measured from the floor's plane. That plane is
  one height for the whole room and the scan's own floor lies a centimetre or two either side of
  it (13 mm below it under the Saloon's sideboard), so the step first lays every corner of the
  scan that is up to 5 cm below the plane on it: a `y` from 0 then takes a leg's faces down to
  the floor wherever the scan has it, and no thing reaches under the floor a reader draws. In
  order: the triangles whose three corners all
  lie in the boxes; less the floor's own (those wholly within 2 cm of it, and those that touch it
  and lie within 45.6 degrees of level, which is `things.LEVEL`: the upright part of the unit
  normal 0.7 or more; the floor as the mesh draws it up to a foot); less those the
  scan has no picture of (under 0.3 of the scan's usual texels a metre, the median of its whole
  mesh by area: a face the scan never saw has one texel or a sliver, and would draw as a shard of
  one colour);
  less those whose centre lies in a
  `drop` box (something else that stood in the box, in the first wall's frame); less the second
  of two triangles on the same three corners that run opposite ways round (a scan gives some faces
  twice, once for each side: the Saloon's has 23 such pairs, one of them in its piano; the first
  stays, since a reader draws both sides of it, and the two together would cancel in the normal
  of a corner only they use; the report counts them under `twice`. The rule reaches the same
  corner numbers only: 323 more of the Saloon's faces are given more than once on copies of their corners,
  93 of them on two texture pages, and are left, one of them in its piano); less every
  connected piece then smaller than `leastArea` (corners within 2 mm of each other are one: a
  distance, joined through the corners between, since a texture seam's copies of a corner stand up
  to 1.4 mm apart in the Saloon's mesh; and a piece is triangles joined side to side, so what
  hangs on a thing by corners alone is a piece of its own). `mirror` is for a
  symmetrical thing the scan saw one side of: it is cut on the plane `u = about` of one of its
  walls, every triangle that crosses the plane being cut on it, the `keep` side stays and its
  reflection stands in for the other, the two sharing the corners on the plane. `closeHoles`
  closes each plain open loop of edges (one that neither forks nor stops) no longer round than
  that many metres with a fan coloured from its rim; the back and the underside, which no scan
  saw, stay open. So does a loop that may be a sheet's own outline: one whose sheets (a sheet is
  the triangles joined through sides that two triangles have and no more) have together no more
  area than a circle that long round. No flat shape has an outline shorter than the circle's of
  its own area, so a flat sheet is not given a second skin, whatever `leastArea` and
  `closeHoles` are; the cost is that a frame too thin to tell from an outline keeps its hole.
  Start each box clear of what
  is the wall's own and stands before its plane (a dado, its rail, a skirting): the wall's relief
  already carries those, and how far they stand differs from wall to wall. Where a thing touches
  such a wall in the mesh no box parts them, and a `drop` box may take the wall's slivers.
  A `drop` box is also how the floor is taken from a thin leg's foot: round such a leg the mesh
  draws the floor up as a tent, in the floor's own picture, with sides steeper than the 45.6
  degrees above (52 to 86 degrees round the legs of the Saloon's sideboard). Steepness alone
  does not tell a tent's side from a low frame's own faces or a leaning leg's, so the step
  keeps it, and it shows as a flare at the foot in the floor's colours. Look at a thing's
  feet in its drawing, and name what is the floor's there in small `drop` boxes (the Saloon's
  counter has three, its piano three at its stool's legs, its loudspeaker one). Where a thing
  stands on something of its own that is not the floor (the piano's steel trolley), hold each
  triangle to its own picture and to the survey's photographs before naming it, and leave what
  neither settles: the piano's note says what was named and what was left.
  `rear` is for a thing that stands with its back to a wall, of which the scan holds the front
  only: no station saw its back; of the halves of its sides by the wall the scan made too
  little (in the shade, at a slant, or shut off), so that behind its front few centimetres the
  mesh draws them caved in, in shards, or not at all; and its top, seen only at a slant, is
  coarse and of uncertain height (the Saloon's loudspeaker, under its sideboard: the scan has
  its top over its whole depth, 2.4 cm lower by the wall than at its front). The entry names one of
  the thing's walls and two planes of that wall's frame: `cut`, where the scan's skin is still
  whole and true, and `back`, where the thing's back stands. Behind the cut the thing's
  triangles are cleared, each one that crosses it cut ON it and only its part before it kept.
  What the kept part has in the cut's plane is the thing's outline there: the sides its
  triangles have in the plane, each a side of the outline however short, two of them joined
  where they share a corner of the mesh. Where the mesh has two corners for one (a scan repeats
  a corner wherever its texture is cut), two runs of sides end on corners that no side joins.
  Two such loose ends within 2 mm of each other are one place of the outline, and where they
  stand apart a side of its own joins the two, so that no hairline runs back between them. A run
  no longer than 2 mm between two such places (a strip of texture that tapers to nothing at the
  cut) is walked through like any other: its two ends are never each other's, and the loose
  ends tied to one another there (each within 2 mm of another, or the two ends of such a run;
  no more than eight) are paired the way that joins most of them and bridges least. Two such
  runs or more in a row at an END of the outline are refused: which of them runs on into
  which is not told at that scale. So a
  join is never longer than 2 mm, and nothing else is welded: corners that stand close along a
  finely made curve stay the corners they are. An end of the outline that the scan left up to
  5 cm above the floor is taken straight down to the floor's plane. That outline
  is then carried straight back, square to the wall, to `back`: a flat strip on each of its
  sides, which begins ON the scan's own corners in the cut's plane, and a fan that closes it in
  the plane `back`, one triangle a side, meeting on the floor midway between the outline's two
  feet. No underside is drawn. So the drawn part has no shape of its own: it is the thing's own
  outline where the scan last saw it whole, and it begins without a step. (A plain box drawn to
  measured planes was tried first on the Saloon's loudspeaker: at the cut its square rim stood
  up to 2.3 cm outside the scan's own chamfered shoulders, a ledge that nobody surveyed.) The drawn
  faces wear the picture the scan's skin has along the cut, drawn out: every drawn triangle reads
  one line of the picture, on its own side's page. The step refuses a cut that does not meet the
  thing's skin in one line that stands on the floor, and says which of these it found, by the
  thing's id and the cut: nothing of the thing at the cut, or only sides of no length; a
  triangle lying in the cut's own plane; a fork (three sides of the mesh at one corner; a loose
  end within 2 mm of a corner of another part of the skin, with no other loose end by it; or
  three runs that end at one place: a second skin of the mesh in the cut, a fold, or short
  strips of texture in a row at the outline's end, which the refusal then names. A second
  skin that only crosses the outline between its corners is told as pieces, or by the run one
  way round); more than eight loose ends tied to one another; pieces (a hole in the skin where
  the cut crosses it, two sheets that miss each other by more than 2 mm, or a second sheet in
  the cut); a closed ring, or several, alone or beside
  the line; an end under the floor's plane or more than 5 cm above it; two ends at one place
  along the wall; a side that lies in the floor's own plane; and an outline that hangs over
  itself. Seen from the middle of its foot, where the fan meets, the outline must run one way
  round: up, over and down. A scan's skin wanders by millimetres, so a corner may stand back
  from the way the outline has come round by 5 mm and no more (its distance from the line of
  sight to the corner furthest round before it); there the fan lies over itself by that much,
  and the record gives the most any corner stands back (`kink`). Further back is an overhang,
  and is refused, whether it is one side or many short ones. Below its two measures (2 mm for
  a join, 5 mm for a corner that stands back) the stage does not tell things apart: short runs
  tied at one place between two seams are walked in the order that bridges least, which need
  not be the skin's own; a part of the skin thinner than 2 mm whose two faces are each cut by
  a seam (a fin, a fold) may be walked with its faces taken for each other; a second sheet
  lying within 5 mm of the skin, seen from the middle of the foot, passes for the skin's own
  wandering; and where two ways of pairing loose ends are equal to the last bit, the one taken
  goes by the ends' places along the wall and then by the numbers of the mesh's corners (a
  scan's order is fixed, so a build is the same each time). What the stage draws is then held
  to the thing's own heights and to where the checker held the thing to the room: its boxes
  and, for a mirrored thing, the reflection of the side of them its mirror keeps (the stage
  comes after the mirror, so a mirrored thing's rear is drawn on both sides of its plane). A
  thing before two walls whose outline, carried back, passes its second box's end is refused.
  The stage comes after the mirror and the holes and
  before the legs. What `rear` costs:
  behind the cut the thing is no longer the scan's own triangles but its outline at the cut
  carried back as far as `back` says. The scan knows nothing of how the thing's sides run
  there, of where its back stands, or of what is on them, and neither the checker nor the step
  can look: measure `back` on the photographs (the foot of a side, seen along the wall) and say
  in the entry's note what it rests on. The record says so: the thing's `repair.rear` gives
  the wall, the cut and the back, how many triangles were cleared and how many of those were
  cut and kept in part, how many sides the outline has, how many of its ends were taken down to
  the floor and how many joins were made, how far the corner that stands furthest back does
  (`kink`, metres), where the outline stands (`u` along the wall and its `top`), and how many
  triangles and corners were added. A thing without `rear` is built without the stage, and its
  files and its record are what they were before there was such an entry.
  `legs` is for thin legs the scan drew badly: a few large triangles each, their sides smeared
  several centimetres deep, ending in ragged points at the floor (the Saloon's counter, whose
  legs are 2.4 cm wide at the floor). Each leg the entry lists is rebuilt below the thing's body
  as a square leg that tapers to the floor: four faces from the floor's plane up to `top`, open
  at both ends, `width[0]` wide at the floor and `width[1]` at `top`, its front face in the plane
  `d` and looking into the room, its middle on the line from `u[0]` at the floor to `u[1]` at
  `top`, and as deep as it is wide, towards the wall. The numbers are in the frame of the wall
  the entry names. It needs one leg face that the scan holds whole, the `template`: the scan's
  own triangles that look into the room on the front of one of the legs listed, whole between
  the heights `template.y`. Measure `width`, and that leg's `u` and `d`, on it. Every face of
  every rebuilt leg then wears its picture from edge to edge (read a little inside its edges, at
  0.12 and 0.88 of its width, where a scanned face frays), and a height outside `template.y`
  takes the picture at the nearest height inside. Before the legs are built the thing's
  triangles of each are cleared, as the mirror and the hole closing left them (the scan's own,
  their reflections, and what the hole closing laid among them): one whose centre lies in the
  leg's `clear` box and whose lowest corner is below `clearBelow` is the leg's, and is cut at
  `top`, only its part above kept; nothing else is touched. So from the floor to `top` the
  rebuilt leg stands alone, and no piece of the scan's leg is left in it or beside it there.
  Set `clearBelow` a little under `top`: what begins between the two in a clear box (the foot
  of an apron that the scan has a little low) is then no leg's, and stays whole. A triangle of
  the body that dips under `clearBelow` in a clear box is taken with the leg, and the body ends
  at `top` there (the Saloon's outer front leg, whose note has the numbers). A rebuilt leg is
  upright in depth, since `d` is one number. Where the scan's leg leans in depth, measure `d`
  where the leg meets the body (at the foot of an apron, say), so that the leg's front stands
  in the plane the body's own has just above `top`, or just behind it, and its open top stands
  under the body. A `d` taken at the foot of a leg that leans back leaves the top standing
  before the body with nothing above it (the Saloon's outer front leg, whose note has the
  numbers). `top` is the author's to hold under the thing's body: neither the checker nor the
  step looks, and legs given a `top` above it are built up through it. Set `top` clear of the
  scan's own corners too, never at a height read off one of them: a corner counts as on a cut
  only within a nanometre of it, and a scan's positions are rounded by tenths of a micrometre,
  so a corner that stands above `top` by less than that has its triangle cut, and what stays is
  a sliver that thin, counted among the triangles cut and kept in part. A leg that stands in the
  mirror's own plane (a middle leg) is not supported: its clear box lies across the plane and is
  refused, and given as its kept half it is built as two legs side by side. A mirrored thing
  lists the legs of the side its mirror keeps, and each is cleared and built again as its
  reflection. The legs are the
  step's last stage, after the mirror and the holes, so that no leg's open end is closed (a cap
  at the floor would lie in the floor's own plane). The step refuses a template that is not one
  whole picture of a face of the scan, and says which of these it found, by the thing's id and
  the place in its entry: no triangle on that leg's front within 1 cm of `d`; a place the face
  does not cover, among those the legs wear and those the step reads besides, every centimetre
  of height between `template.y` at three shares of the leg's width (the two the legs read and
  the middle); places read on two texture pages (a leg is drawn from one: the face's own
  triangles may lie on several, as the Saloon's do where the apron begins, so long as what is
  read lies on one); texture positions that are not one flat picture of the face, one of them
  more than 2 cm on the face from the flat picture nearest them all (the scan's texture cut
  across the face, though both parts lie on one page, or two skins of the mesh each read in
  part; the Saloon's own positions lie within 5 mm); and positions that are no picture at all,
  one point of the page or a line across it. What `legs` costs: below `top`
  a rebuilt leg is no longer the scan's own triangles but a shape drawn from a few numbers, all
  its faces wear a picture the scan took of one face of one leg, and it stands where it was
  measured to stand. The record says so: the thing's `repair.legs` gives how many legs were
  built, how many triangles were cleared (the thing's, as the stages before left them: a
  mirror's reflections and the hole closing's fans are counted with the scan's own), how many of
  those were cut and kept in
  part, and how many triangles and corners were added. So use it where the scan's legs would
  draw worse than that, and nowhere else: a thing without `legs` keeps the legs the scan gave
  it, and its files and its record are what they were before there was such an entry.
  `check_room.py` holds the boxes to their walls and, together, to the outline (with the
  reflection of a mirror's kept side), the mirror's plane to its wall's box and each drop box to
  the thing; a thing's `rear` to the thing: the wall it names one of the thing's, `back` behind
  `cut`, the cut inside the thing's box on that wall and the back no nearer the wall than the box
  begins, the thing's heights beginning at the floor, and no `legs` beside it (whether what is
  drawn stays inside the thing's other boxes is the step's to tell, on the mesh);
  and a thing's `legs` to each other and to the thing: the wall they name one of the
  thing's, `clearBelow` under `top` and `top` inside the thing's heights, no width over 0.3 m,
  the template one of the legs listed with its heights in order between the floor and `top`,
  each leg inside its own clear box, each clear box inside the thing's boxes and on the side
  its mirror keeps, and no two legs standing in one another at any height from the floor to
  `top` (a leg listed twice would be built twice; two that are clear of each other at both ends
  are found where one crosses the other, or leans past it, between them). `roombuild/things.py` says what the step does and how its
  mesh file is laid out.
- **Stations**: list every one the room uses. `room` stations must lie inside the outline;
  `doorway` stations name the opening they stand in or just beyond (up to 2 m beyond its face);
  `outside` stations need a note.
- **Floor patches**: a `floor-patch` edit fills a rectangle of the floor photograph (`x` and `z`,
  planner metres) from the same floor a stated way off: `from: {dx, dz}`, so that the texel at
  (x, z) takes the one at (x + dx, z + dz). The floor step lays it in whole texels: each edge of
  the rectangle and each part of the offset is rounded to a texel on its own
  (`roomlib.floor_patch_texels`), so the texels laid can be one wider or narrower than the metres
  say, and their source one nearer or further. It is for the mark of what
  stood on the floor when it was scanned and is not in the room's picture (an open door's leaf).
  What stood there and stays in the room is cut as a thing, and the floor is left as scanned
  round it (the Saloon's loudspeaker). A `floor-refill` is a disc, rolls along the boards only and needs a
  `refill.shift`; a floor patch is a rectangle, takes from any direction and needs none (gate
  B29). It is feathered inward over 5 cm (`roomlib.FLOOR_PATCH_FEATHER`) as a wall's patch is:
  nothing in the texels along the rectangle's edge, full strength from 5 cm inside it. So end the
  rectangle 5 cm and a texel past what it covers; along an edge that lies on a wall the last 5 cm
  still show what lay beneath. Every patch takes from the flattened floor as it was before any of
  them (after the refills), so no patch copies another's work, and `check_room.py` refuses a
  source that overlaps any floor-patch rectangle, its own included: it would copy a mark. The
  patches are laid in the order of `edits`, and where two rectangles overlap the later in the list
  lies over the earlier. So the order of the `floor-patch` edits matters wherever their rectangles
  overlap, and nowhere else: the same edits in another order are another floor there. To cover one
  mark from two sources, overlap them by twice the feather, so that each is at full strength where
  the other fades, and list last the one that is to show where they meet. Choose the offset on the
  floor photograph. The floor's pattern has to run on across the
  rectangle's edges, so the offset is a repeat of the pattern: the correlation of a band of clean
  floor round the rectangle with itself moved has its peaks there. And the source has to be clean
  floor: look at it. A herringbone field repeats along its courses and across them; a border of
  straight planks only along its wall. A mark that lies on both takes a rectangle for each. The
  check also holds the ranges in order, the offset to something, and the rectangle and its source
  to the outline: no wall through either and its middle in the room, so a rectangle that is
  exactly a pier is refused. Then it works the texels out with the floor step's own function and
  holds them to the floor photograph, which is laid in whole texels from the outline's lowest x
  and highest z and can stop up to half a texel short of its other two sides: a source that ends
  on a wall in metres can end a texel past the photograph. And it holds the rectangle to one
  texel at full strength each way (`roomlib.floor_patch_least`): 13 texels at 120 a metre, where
  10 cm is 12 and its strongest texel would take five sixths of its source. So the floor step
  refuses nothing the check has passed. A room without `survey.floorPhoto.ppm` has no floor
  photograph, and the check refuses its floor patch.
- **Survey**: `walls.segments[].survey` keeps a wall's name in survey files (the Grand Hall's
  fireplace wall is `fire`), its tile count, an `anchorE57` where the rendered elevation starts
  if that is not the corner, and a `reliefId` when its id is longer than GHR1's 12 bytes.
  Without an anchor, views start at the corner; without a count, tiles are
  `ceil(length / tileMaxLength)`.
- **Stray texels** (`survey.wallViews.strayTexels`): how many covered texels of one elevation
  tile may lie off their own centres and be left out (gate B24). Leave it out until a room's
  renders need it: the labels step then names the tile and the offsets, and the texels should be
  looked at first (a few, metres outside the view's near and far, on a surface seen edge-on). A
  grid in the wrong place moves every texel, so no small number lets it through.
- **Ceiling view**: the camera's up is planner +z, so every room's ceiling image has columns
  along planner +x and rows from planner +z (for the Grand Hall, E57 −X and +Y, as before).
- **Ceiling relief** (`survey.ceilingRelief`): one GHR1 entry with u = planner x, v = planner z
  and depth = `ceiling.height` − y, positive towards the room like the walls' depth. Its
  triangles run counter-clockwise seen from below. The fittings' footprints are removed up to
  their tops; a texel more than 60 texels from anything measured takes `ceiling.height` (counted
  in `relief/ceiling.json` as `unfilledInside`); an odd size is padded rather than cropped, and
  the mesher places vertices at the exact spacing (`ppmU`, `ppmV`), `ppm` being nominal.
- **Outputs** (`survey.outputs`): the published files and their pixel sizes. The Grand Hall
  publishes its nine files and no `survey.json`; a new room also publishes `survey.json`.

## What stays in code

The method stays in the scripts: projection weights and the consensus passes, nadir
thresholds, the window glass test, the filters and fill passes, corner fin thresholds, the floor
flattening scales, the encodings (WebP quality, the glass alpha 255 − 127 g) and the packing
gutter. The config holds what changes from room to room: geometry, edits, occluders,
resolutions, extents, layout, outputs and the per-surface projection arguments.
`survey.methodRevision` (absent = 1, as the Grand Hall was built) selects code-defined changes
of method that would alter the Grand Hall's output; revision 2 adds one, opening-aware corner
statistics.

## Building a room

    python -X utf8 tools/surveyed-rooms/build-room.py <room.json> <work-dir> [--publish DIR]
        [--from STEP] [--to STEP] [--inputs-from DIR [--reuse-depth]] [--twin URL] [--plan]
        [--expect-legacy] [--relief keep|rebuild] [--list] [--only ID] [--resume]
    bash tools/surveyed-rooms/build-room.sh <room.json> <work-dir> [<publish-dir>]

| # | Step | Runs (in the work directory) | The Grand Hall's script |
| --- | --- | --- | --- |
| 0 | check | `check_room` and the build's own checks; writes `room.json`, `views/`, `build/{stations,ledger,plan}.json` | `wall-views.py`, committed views |
| 1 | inputs | `roombuild/step.py inputs`, `dump-mesh.mjs` | `fetch_inputs.py`, `dump-mesh.mjs` |
| 2 | depth | `render-depth-room.mjs build/stations.json 1024 data/depth1024` | `render-depth.mjs` |
| 3 | surfaces | `render.mjs views/views-walls.json out-walls`, and the ceiling's | `render.mjs` |
| 4 | corners | `step.py corners`: the corners' fins moved back onto their walls (`out-walls/*.fixed.f32`) | `fix-corners.py --positions-only` |
| 5 | labels | `step.py labels <wall>` per wall: each block's sharpest station (`proj/labels-<wall>.npz`) | `label-views.py` |
| 6 | walls | `step.py wall-photo <wall>` per wall: the 2.5 mm and 5 mm orthophotos, seams levelled; then `step.py canvases <wall>` for each wall with a `canvas` edit | `project-walls.py --labels`, `canvas-veil.py` |
| 7 | project | `step.py project-ceiling`, `project-dome <id>`, `project-floor` | `project-ceiling.py`, `project-dome.py`, `project-floor.py` |
| 8 | windows | `step.py windows`: the masks, the layers and `build/glass.json` (with the scan check) | `window-relief.py` |
| 9 | atlas | `step.py atlas` | `pack-atlas.py` |
| 10 | relief | `step.py wall-depth`, `relief-mesh-room.mjs build/relief-walls.json`; with a ceiling relief, `step.py ceiling-relief` and its GHR1 | `wall-depth.py`, `relief-mesh.mjs` |
| 11 | overhead | `step.py overhead proj` | `pack-overhead.py` |
| 12 | floor | `step.py flatten-floor`, `step.py pack-floor` | `flatten-floor.py`, `pack-floor.py` |
| 13 | detail | `step.py detail <wall>` per wall, then `step.py pack-detail`: the walls at `survey.detail`'s texel, cut into tiles with `detail/index.json` | `project-detail.py`, `pack-detail.py` |
| 14 | things | `step.py things`, only for a room whose config has `things` (gate B28): each thing cut from the scan's mesh (`data/mesh`) into `proj/thing-<id>.bin` and `proj/thing-<id>.webp`, with `proj/things.json` | none: this driver's own |
| 15 | publish | `build/survey.json` (schema version 2, below); with `--publish`, the outputs (the things' files among them) and the detail folder (DIR must be `survey.publish.folder`) | the tail of `build.sh` |

The order is `build.sh`'s, and `prove-build-identity.py --static` compares the two lists. A room
without `things` has no `things` sub-command at all, so the Grand Hall's list, its ids and its 32
rows are as they were.

### How the walls are coloured

The walls take each part's colour from the one panorama that photographed it most sharply, as the
Grand Hall's do (`tools/grand-hall-survey/README.md`, "The walls: the sharpest photograph"); the
ceiling, domes and floor keep the weighted blend. Nothing of that method is copied into this
folder. `roombuild/walls.py` points the Grand Hall scripts' own globals at the room's values
(`roombuild/legacy.py`) and runs each script's `main()`, one process per wall:

| The script reads | From the config |
| --- | --- |
| `project.VIEWS`, `project.STATION_IDS`, `project.CHANDELIERS` | the work directory's `views/`, `stations`, `occluders` |
| `bestview.WALLS`, `SRC_TOP`, `FLOOR`, `COS_MIN`, `MAX_DIST`, `OCCLUDER_MARGIN` | each wall's survey name, anchor, u axis, normal and length; `wallViews.heightRange[1]`; `transform.floorZ`; `projection.walls.cosMin` and `maxDist`; `projection.walls.occluderMargin` (0.0 without the key: no margin, gate B25) |
| `project-walls.NORMALS` (its wall names) | the walls in order |
| `canvasveil.CANVASES`, `PITCH` | the `canvas` edits; one elevation texel |
| `project-detail` and `pack-detail`: `TEXEL`, `TILE`, `GUTTER`, `PPM`, `V_MIN`, `V_MAX`, `ROW`, `LENGTH`, `PATCHES`, `SRC_COLUMNS`, `NAME`, `ATLAS`, `GLASS_STRIPS` | `survey.detail`, the atlas's layout, the photo patches, the walls with narrow tiles (B23), the wall ids, `outputs.walls[0]`, the strips of the walls with clear glazing |

A global that is no longer in its script stops the build (`legacy.point`). `projection.walls.pCos`
and `qDist` belong to the blend and are no longer read for walls. The method counts in elevation
texels (a block is 8 x 8, seams feather over 8 and blend over 24), so `wallViews.ppm` 200 gives the
Grand Hall's 40 mm blocks. A `canvas` edit names a varnished canvas (`id`, `wall`, `u`, `v`, and
`veil: false` to return it to its photograph's level only); a room without one runs no canvas step.

Two pieces are still ports, because their scripts are flat and built round the Grand Hall's four
walls: `roombuild/corners.py` (`fix-corners.py`, with four gates inside its loop) and
`roombuild/atlas.py` (`pack-atlas.py`'s body; its `fill` and `fill_sparse` are taken from the
script's source and `canvasveil.py` is imported). T2 runs both against their scripts.

Inputs and depth maps already in the work directory are kept. `--inputs-from` hard-links (or
copies) another work directory's manifest, mesh, mesh dump and this room's panoramas; the inputs
step then checks the manifest, mesh and panoramas against the manifest's SHA-256. Its depth maps
are taken only with `--reuse-depth`, because the manifest holds no hashes for them: by default
the depth step renders every map, so an identity run compares the renderers too. Every path
taken from another tree is listed in `build/linked.json` (with the tree it came from, local
provenance) and, by name and how it was linked only, in `survey.json`; `prove-build-identity.py`
reports those files as linked, never as identical.

The config is checked before anything reads it, in every mode. A file that is not there, is not
JSON or is not well-formed is refused in `check_room.py`'s own words, and a config without a survey
block the build needs is refused by that block's name, before the work directory is made.

`--from`/`--to` run a span of steps (the check always runs, and refuses if the views changed
under rendered surfaces). No step rewrites another's files, so any step can be the start.
A `floor-patch` edit on a built room is `--from floor`.
Editing patches on a built room is `--from atlas` (the detail tiles repeat them, and the run goes
on to `detail`); a `canvas` edit is `--from walls`. Changing a window, its glass block, the walls
or the wall views needs `--from windows`: the windows step records a digest of those facts in
`build/glass.json`, and the atlas and relief steps refuse masks made from other facts. It also
deletes the masks of walls that no longer have glazing. Every step's command, time, exit status
and the digests of the files it wrote are appended to `build/steps.json`.

The walls' steps run on four threads (`SURVEY_THREADS`) at below-normal priority, hold one
panorama at a time, and pause between stations while the file `SURVEY_PAUSE_FILE` names exists.
The labels step holds BLAS to one thread: `roombuild/step.py` sets `OPENBLAS_NUM_THREADS`,
`OMP_NUM_THREADS` and `MKL_NUM_THREADS` to 1 for it before anything loads numpy, as `build.sh` and
`label-views.py` do for the Grand Hall. Its four band threads each call BLAS, and with BLAS running
threads of its own under them the calls deadlocked or crashed on Windows (three runs of four on the
Grand Hall's end wall). Set nothing higher for that step. The thread counts do not change the
result: on a region of that wall round its portrait (u 2.5 to 8.1 m, v 1.5 to 5.0 m; 12,549 blocks),
four BLAS threads under one band thread and one BLAS thread under four band threads gave the same
21 arrays.
A wall's labels are the build's longest sub-command (the Grand Hall's README gives about 40
minutes for its four walls on four cores, most of it the two long ones).

**One sub-command at a time.** A build is a list of sub-commands, each one process: a wall's
labels, a wall's photographs, the ceiling's projection. `--list` prints them with their ids,
`<step>:<n>` counted from 1 within the step (`labels:3` is the third wall's labels; `publish:1`
is the record), and writes nothing. `--only ID` runs exactly one, after the check and whatever its
step needs first (the inputs' links, the relief's job files), and records it in
`build/steps.json` like any other. `--resume` skips a sub-command whose last record ended with
exit 0 for the same command and the same config, when nothing it may depend on has run since
(any earlier step's sub-command, and the earlier ones of its own step unless it is one per wall or
surface) and every file it wrote is still there with the recorded size and SHA-256. A build
stopped anywhere, by a failure or by its caller, so picks up at the first sub-command that is not
done; `--list --resume` shows which those are. A changed config skips nothing, because the build
cannot tell which steps a change reaches: the check and each step's own refusals run as ever, and
`--from` says where to start. So a caller that may not hold a shared machine for a whole build
runs `--only` for each id in turn, or lets a `--resume` run be stopped between sub-commands, and
takes its lock round each call; the driver knows nothing of locks. Two cautions: the depth maps
and the surfaces are each one sub-command for the whole room, and a patch copied from another
wall (B20) rewrites its wall's detail image, so `--resume` projects that wall's detail again.

**Publishing.** `--publish DIR` copies `survey.outputs` and replaces `DIR/detail` whole. A config
with `survey.atlas.alphaFrom: "published"` (the Grand Hall) is published as `build.sh` publishes
it: `step.py atlas --alpha-from DIR` keeps the alpha of the atlas already in DIR (its glazing was
measured against that glass), the relief in DIR stands unless `--relief rebuild`, and
`check-atlas.py` must pass before anything is copied. Without `--publish` the same config builds
its own glass and relief, which is the identity run below. Other rooms' alpha is always their
own glass mask.

**A wall no station sees.** `label-views.py` labels a block from the stations that see it, and a
wall none sees (a nook round a corner, a face behind a screen) comes out with no labelled block.
`project-walls.py` then has nothing to level or colour and ends in its own statistics, with an
`IndexError`; the Grand Hall has no such wall. The room build reads the label step's own report and
stops there by name, after the labels and again before the photographs, saying what a station
needs in order to label a wall. `check_room.py`, given the manifest, warns of it before any work:
it tries lines of sight in plan from every station to five points along each wall (within
`projection.walls.maxDist`, no more edge-on than `cosMin` allows, with no solid wall or partition
of the outline between; a doorway station looks through its own wall). A plan knows nothing of
furniture, door leaves or a screen seen over, so that is a warning and the label step decides. On
the four rooms measured so far it names two walls, the Robert Adam Room's `nook-5` and `nook-6`,
which a build of that room by another lane had found unlabelled (16 November 2026).

### The record: `survey.json`

`roombuild/publish.py` writes `build/survey.json` for every room and publishes it for a room whose
`survey.outputs.manifest` names it (the Grand Hall's is `null`: its folder gets its nine files and
its detail tiles, and no record). It is schema version 2, the version the web's reader takes. The
contract is that reader's code, `packages/web/src/components/surveyed-room/survey-record.ts` (a Zod
schema and its cross-checks, described in `docs/engineering/surveyed-rooms.md`); the record holds
everything a reader needs to place the published files, and more that it drops.

| Key | What it says | From |
| --- | --- | --- |
| `schemaVersion` | `2` | |
| `slug`, `revision`, `captured` | the room, the survey's revision (an integer from 1), the capture's date | `slug`, `survey.publish.revision`, `source.captured` |
| `room` | `name`, `venue`, `ceilingHeight`, `outline` (the wall faces' corners in planner x, z, counter-clockwise seen from above) | `name`, `venue`, `ceiling.height`, `walls.vertices` |
| `walls[]` | one per outline segment, **in outline order**: `id`, `reliefId`, `length`, `height`, `kind`, and `atlas`, its strip's top-left texel, width and height | `walls.segments`, the atlas's layout |
| `atlas` | `size`, `ppm`, `vRange`, `row` (a strip's height), `files` (the atlas at each published size, **largest first**), and for the record `alpha`, `alphaFrom`, `packing`, `writeOrder` (the walls in the order their strips were written) | `survey.atlas`, `survey.outputs.walls` |
| `relief` | `container`, `file`, `order` (the entries' ids), and the meshing's `ppm`, `vRange`, `depthRange`, `simplifyError` | `survey.relief`, `survey.outputs.relief` |
| `ceiling` | `extent` (the outline's bounding box, which the ceiling view covers exactly), `orientation`, `files` largest first, and `relief` (`file`, `id`, `reference`, `heightRange`, `ppm`, `convention`) where there is one | `survey.outputs.ceiling`, `survey.ceilingRelief` |
| `floor` | `extent`, `orientation`, `files` largest first | `survey.outputs.floor`, `survey.floorPhoto` |
| `detail` | `folder`, `texelMetres`, `tileTexels`, `gutterTexels`, `tiles` (a count), `totalBytes`, and `index`: the tiles' index (`file`, inside the folder, with its `bytes` and `sha256`) | `survey.outputs.detail`, `detail/index.json` |
| `things[]` | only for a room whose config has `things`, one per thing in the config's order: `id`, `name`, `mesh` and `picture` (two names in `files`), `vertices`, `triangles`, `bounds` (`min` and `max`, each x y z in the planner frame: the mesh's own bounding box), `source` (`"scan-mesh"`) and `repair` (what the mirror and the hole closing did; for a thing whose config has `rear`, what the drawing of its rear did, and for one whose config has `legs`, what the rebuilding of its legs did: without those keys its rear and its legs are the scan's own) | `things`, `proj/things.json` |
| `files` | every published file in the room's folder: `bytes`, `sha256` | the files in `proj/` |
| `openings[]`, `glassScan` | each window's glazing and glass planes; what the scan said about them | the config, `build/glass.json` |
| `configSha256`, `methodRevision`, `tools`, `linkedInputs` | the config the files were built from, the method's revision, the tools' commit and the meshoptimizer behind each GHR1 file, the inputs taken from another work directory (`linkedInputs`: name relative to the work directory, `how` it was linked, and its `sha256` where `build/linked.json` has one; never the tree it came from) | `build/linked.json` |

- **Orientation.** Both overhead photographs have their columns along planner +x and their rows from
  planner +z (the top row is the extent's highest z): `"columns planner +x, rows from planner +z"`.
- **The floor's extent** is the rectangle its texels cover, not the bounding box: the floor
  projection lays whole texels of 1 / `floorPhoto.ppm` from the box's lowest x and highest z, so the
  photograph ends up to half a texel short of or past the other two sides (the Saloon's reaches
  x 6.095667 for the outline's 6.095 and z -3.736 for -3.734). The web's reader, and
  `record_faults` with it, lets a photograph stop 5 mm short of the outline. That is more than half
  a texel only above 100 texels per metre (4.17 mm at the 120 all four rooms use; at exactly 100 half
  a texel is 5 mm, and float rounding decides), so a coarser floor photograph can be refused though
  it is whole: keep `floorPhoto.ppm` at 101 or more for a room that publishes a record (just above 100
  is not enough: the extent is rounded to a micrometre, and outlines on a micrometre grid were found
  refused at 100.0001 and 100.001, none from 100.01 up). The extent
  depends only on the outline and `floorPhoto.ppm`, so the build's check lays it as publish will and
  refuses such a room's config, before any build, when the reader would refuse its floor.
- **Largest first** is by pixel count, whatever order the config lists the sizes in.
- **`files` holds plain names only.** The detail tiles' index lives in the detail folder, so it is
  in `detail.index` (version 1 listed it in `files` as `detail/index.json`, which the reader's rule
  for file names refuses).
- **The record names nothing on the build machine.** It is published into a public repository, so
  `linkedInputs` is `{"data/manifest.json": {"how": "hard link"}, ...}`: each input by its name
  relative to the work directory, how it was linked, and its `sha256` where `build/linked.json` has
  one. The tree an input came from stays in `build/linked.json` (which `prove-build-identity.py`
  reads). `record_faults()` refuses any string key or value anywhere in the record that is an
  absolute path (a drive letter and `/` or `\`, a UNC `\\`, or a leading `/` and a name; URLs,
  relative names and a lone `/` are not), and `--publish` then copies nothing.
- **`tools.commit` is the commit the publish ran from**: the checkout's HEAD when `publish:1`
  wrote the record, with `dirty` true where `tools/` held uncommitted changes then. It says
  nothing of the commits the earlier steps ran from: a set is built over days, and a step that a
  later commit did not touch is not run again. `build/steps.json` holds each sub-command's own
  record (the hash of the config it ran for, when it ran, its exit status, and the size and
  SHA-256 of every file it wrote), and no commit either: which run wrote a published file is read
  there and from the files' hashes.
- **The detail tiles are read by nothing yet.** The web's reader takes no `detail` key and fetches
  no tile: it draws the walls from the atlas. The tiles and their index are published as part of
  the set's format, for a reader that will draw the walls at their 2 mm.
- **An open segment** has no elevation: its wall is recorded in its place with `atlas` and
  `reliefId` null, which no reader can draw yet (the reader wants a strip and a relief for every
  segment).
- **Things** are an optional block of version 2: a reader that does not know it draws the room
  without them, and a room without things has no such key (never `null`, which the reader
  refuses). A thing's mesh is `"VTH1"`, three little-endian uint32 (corners, triangles, bytes of an
  index: 2 for 65,535 corners or fewer, else 4), the positions (float32 x y z, planner frame,
  metres), the texture positions (float32 u v, v up from the picture's bottom), the indices, and
  zero bytes to a multiple of four; its picture is the texture pages it uses, side by side. Of a
  page only the texels the thing's triangles read are kept as the scan has them (those whose
  centres lie within a texel of a triangle's place in the page); every other texel, which is
  some other part of the room, takes the colour of the nearest kept one. Each page lies in a
  gutter of 8 texels of its own edge, so a face that reaches its page's edge is not coloured
  from the page beside it, drawn at full size or down to a sixteenth of it (the Saloon's pages
  are 512 texels; smaller than a sixteenth, a page's edge takes some of its neighbour). The
  block is the things step's own report (`proj/things.json`), which also holds each file's size
  and SHA-256, the config entry the thing was cut for and the frame it was cut in (the room's
  transform and its walls' places in the scan). The step takes an old report away before it
  cuts and writes the new one last, whole or not at all. So `--publish` first holds the files to
  the report: a report that is not whole, a config entry or a frame that changed since the step
  ran, a file that is not the step's, a mesh the reader would refuse, or counts and bounds that
  are not the mesh file's own stop it,
  with nothing copied. `record_faults` holds the block to the reader's shapes and to the record
  (both names in `files` and nowhere else, the mesh file's length the one its counts make, the
  bounds inside the outline's box and the room's height).

`publish.record_faults` repeats the reader's refusals. First its shapes, field by field with the
reader's types: a string is a string matched whole as JavaScript matches it (no final newline, ASCII
digits), `captured` is a day on the calendar, a number is finite and never a bool, a strip's texels
are whole numbers from 0 and sizes and counts whole numbers from 1. Then, on a record whose shapes
hold, its cross-checks (one wall per segment and its length, the strips, the relief's order, every
named file listed, largest first by bytes), with the reader's tolerances: a T0 test
(`ReaderTolerances`) reads them out of `survey-record.ts` and compares. It never skips: a reader
that is missing, or that no longer exports one of the four as a plain number on the one line that
declares it (a rename, a dropped rule, an old value parked in a comment above the new one), fails
it. Only those four are tied: the step's other copies of the reader's rules (the schema version,
the patterns for a file's name, a slug and a hash, the twelve bytes of a relief's id) are compared
by no test, and a change to one of them in the reader alone shows only when a record the tools
wrote is read by the web's own parser. It judges the record as the published JSON reads. For a
room that publishes its record, writing it prints any fault and `--publish` refuses it with
nothing copied.
A fault a config can carry is refused before any build: `check_room.py` matches the schema's
patterns whole in the same way and holds every date (`source.captured` among them) to the
calendar, and the schema takes `survey.publish.revision` from 1 only. Before it looks at any
geometry it also refuses, by its place in the file, a number that is no finite float: an
infinity or a NaN (Python's JSON reader takes both words), or a whole number too large to be a
float. A file that holds a whole number of more than 4,300 digits is refused unread, since
Python reads none so long. That is all it holds of a number's size: the schema bounds few of
them, and a finite number of no use to the geometry (a corner at 1e16) is not looked for. For a
room that publishes its record, the build's own check also refuses a config with no revision.
Raise it by one whenever a room's published files are built again in place after its set has
been listed on the web: the reader asks for every file at the revision its registry gives, so a
browser never pairs a new record with a file it kept from the old one, and the registry's entry
is raised with the set (the Saloon's is 3: raised when its counter's legs were rebuilt, and again
when its loudspeaker's rear was drawn).
The proof that the reader takes a real record is its own parser run over it: see Proofs.

`SURVEYED_ROOMS_TEST_DEPTH_SIZE` (tests only) shrinks the depth maps (gate B21);
`SURVEYED_ROOMS_NODE_ROOT` meshes the relief with another checkout's meshoptimizer (gate B22).
Both are recorded in the ledger, and `--publish` refuses either. `survey.json` records the
meshoptimizer version that simplified each GHR1 file. `--publish` also refuses glass that the
scan disagrees with.

The Grand Hall's scripts in `tools/grand-hall-survey` still build it with `build.sh`. Five of them
carry a seam for this driver, each with its old value as the default: `project.py` (`VIEWS`, the
folder `load_views` reads; `STATION_IDS`, a room's stations in place of scan 0 to 48), `bestview.py`
(`COS_MIN`, `MAX_DIST`, the two limits `visibility` held as literals; `OCCLUDER_MARGIN`, 0.0, with
the functions that apply it), `label-views.py` (its statistics and texel labels read
`bestview.OCCLUDER_MARGIN`: at 0.0 they run as written, B25), `pack-detail.py` (`ATLAS`,
the atlas file's name; `GLASS_STRIPS`, the glazed walls' strips, where it assumed the window wall
at the atlas's origin; its wall loop reads `LENGTH`) and `project-detail.py` (`SRC_COLUMNS`, empty:
the orthophoto columns of a wall whose tiles are narrower than its rounded length, B23). The steps import `project.py`, run the
walls' scripts whole (above), use `window-relief.py`'s and `wall-depth.py`'s helpers and
`fetch_inputs.py`, call `dump-mesh.mjs`, `render.mjs`, `surface-offset.mjs` and `page-server.mjs`,
and port the rest of the scripts' statements with their literals replaced by config values.

### Gates and the ledger

Every code path the Grand Hall never used sits behind a gate. `build/ledger.json` lists the
gates a config opens, computed before any work; `--plan` prints them and writes nothing;
`--expect-legacy` refuses to run unless the ledger is empty.

| Gate | Opens when | What changes |
| --- | --- | --- |
| B4 | a wall is not axis-aligned in E57 | depth by dot product; fins move along the normal |
| B5 | a wall is shorter than 1.1 m | no corner fin search |
| B6 | a wall end is a reflex corner | no fin search at that end |
| B7 | `methodRevision` ≥ 2 | corner statistics ignore window and arch openings and open doors |
| B8 | a wall is shorter than 2.0 m | corner intrusions take reference 0 |
| B9 | a wall end is a reflex corner | no intrusion clearing at that end |
| B10 | glazing other than clear | the glass mask from `opening.glass` (any of its planes), two planes honoured, checked against the scan; the wall keeps every detail tile (a wall with clear glazing leaves out the tiles that are all glass, where the planner shows the city) |
| B11 | a clear window with a segmental head | the colour test with a segmental outline |
| B14 | no `atlas.placement` | strips packed on shelves (next-fit, then first-fit decreasing), 8-texel gutters repeating the edges |
| B16 | `survey.ceilingRelief` | the ceiling's height field, meshed as a GHR1 entry |
| B17 | `floorPhoto` without `refill.shift` | floor refills skipped |
| B18 | the outline is not a rectangle | floor texels outside it leave the floor mask |
| B19 | boards run along z | refills roll along rows |
| B29 | a `floor-patch` edit | after the refills, or with none (B17), each patch's rectangle of the flattened floor takes the same floor its `from` offset away, feathered inward over 5 cm (`floor.patch_floor`); every patch takes from the floor as it was before any of them, and they are laid in the config's order, a later one over an earlier where they overlap. One ledger row a patch, in that order: its rectangle, its offset and its source's rectangle |
| B20 | a `copy` patch | the patch is taken from another wall, after every wall's own edits, in the atlas (which then holds every wall's orthophoto at once) and in the detail images (`roombuild/walls.py`) |
| B23 | a wall's tiles are narrower than its rounded length | each tile's width is rounded on its own, so the tiles can add up to fewer columns than `round(length x ppm)` (the Saloon's fireplace wall: 1556 against 1557). The Grand Hall's scripts count the wall's right end, its relief's width and its atlas crop from the rounded length, which lies inside its tiles (4227 of 4228); such a wall ends at its tiles' last column instead, in the corners, the relief, the atlas and the detail's mapping onto the atlas |
| B24 | `survey.wallViews.strayTexels` is set | the corners step leaves out of each elevation tile (uncovered, as where the mesh has a hole) the covered texels whose rendered point lies more than 1 mm from the texel's own centre, up to that many a tile, and lists them in `build/stray-texels.json`; a tile with more stops the build. `render.mjs` draws a surface seen edge-on (the floor under a wall) as a sliver less than a texel high and can extrapolate along it, so the point it writes lies metres off the view's slab and millimetres off the texel. The labels and the photographs place every texel at its centre and refuse a tile with one elsewhere (`bestview.Grid`, as before): that check is unchanged and still runs on what the corners step wrote |
| B25 | `survey.projection.walls.occluderMargin` is set | the walls' labels count a station's view of a texel only where nothing nearer stands within that margin of the ray, measured at the occluder (`bestview.OCCLUDER_MARGIN`, `occluder_cube`, `clear_of_occluders`; `label-views.py`). The scan's mesh outlines a thing standing proud of a wall smaller than the panoramas show it, so along the edge of the zone it hides from a station, the station's photograph still shows the thing on wall the mesh says is in view; one station a block prints that rim sharply, far from the thing. A surface counts as an occluder when it is nearer than the texel by more than the visibility test's tolerance plus what the wall's own slope explains over the margin. That allowance is the wall's alone, so a floor, a ceiling, a side wall or a pilaster's flank that meets the wall counts as an occluder of the texels beside it, though it hides nothing: a known cost, a band along every such junction about as wide as the margin, in which a station that faces the wall loses its view (0.50% of the views in an empty room at 50 mm, all within 5 cm of a junction; measured under "Real data, the ghosts above the Saloon's pediments"). The margin is looked for in a square of up to 16 cubemap texels round the ray, measured with the ray's own texel: along the square's diagonals it reaches up to 1.4 times the margin, and it reaches the margin in full only where the occluder stands far enough from the station (for 50 mm on 1024-texel depth maps, 1.6 m at a cube face's centre, 2.7 m at the middle of an edge and 3.65 m in a corner; nearer than that it is what 16 texels span there, at half a metre 16 mm at a face's centre and 7 mm in a corner). `labels-<wall>.json` counts the views the margin left out and those of them for which it was so capped; that second count is of views left out, and says nothing of the views the cap let through (a view whose occluder lies beyond the 16 texels, though within the margin, counts as clear). A texel none of its block's six ranked stations sees clear asks the block's one sequence (`block_sequence`: the block's ranked stations, then every station by how much of the block it saw at all, in a stable sort where a tie goes to the earlier station, so that a build made again is the same build): it takes the first station of the sequence that saw it clear (`clear_views`), and where none did, the first that saw it at all, a doubtful view (`doubtful_views`), so nothing a station saw becomes a hole; `labels-<wall>.json` counts both under `occluder_margin`, with how far the doubtful views given pass from the occluder's outline (`bestview.occluder_clearance`), which is reported and decides nothing |
| B26 | a `behind` edit | the corners step moves the covered texels of the edit's rectangle that stand more than 0.06 m before its row's depth back to that depth, as it moves a corner's fin: each row's depth is the median depth of the strip of wall just beyond the rectangle on the named side (0.10 m wide; a row with no wall in the strip, where it lies in an opening (B7) or a hole in the mesh, takes a depth interpolated from the nearest rows that have one, and the step counts such rows), or the one depth given for every row (metres before the face; `check_room` holds it inside `survey.relief.depthRange`). Two edits on one wall each read the wall as scanned: where they overlap, a texel the later one moves takes its depth. An edit that can move nothing stops the build and says why: its rectangle lies between two texel rows or columns, or the strip lies in an opening or a hole on every row. The labels, the photographs, the 2 mm detail and the relief all read those positions (`out-walls/<view>.fixed.f32`), so the wall behind is photographed from the stations whose distance maps show it past the thing, the station that faces the thing no longer counts there, and the relief has no lump. Texels that no station saw stay without a photograph, as anywhere: a patch covers those |
| B28 | the config has `things` | the things step runs (`things:1`): each thing is cut from the scan's mesh, its two files are among the outputs, and the record gains its `things` block (one ledger row a thing, with its walls and its repairs) |
| B21 | `SURVEYED_ROOMS_TEST_DEPTH_SIZE` is set | test-sized depth maps (never published) |
| B22 | `SURVEYED_ROOMS_NODE_ROOT` is set | another checkout's meshoptimizer meshes the relief (never published) |

The Grand Hall opens none. The Saloon opens B5 (4 returns), B8 (4 returns), B6 and B9 (8 reflex
ends), B7, B10 (3 bays), B14 (a 4096 × 2304 atlas), B16, B17, B18, B29 (three rectangles of its
floor's photograph, described below), B20 (three patches from
other walls: the dado behind the sideboard, the door and panelling behind the piano, and the
passage door, which stood open), B23 (the fireplace wall), B24 (up to 8 texels a tile; its renders
hold two, both in `wall-fireplace-0`), B25 (a margin of 50 mm), B26 twice (the lobby door's
open leaf moved back whole, to the door case's depth, and then the first lettered board behind it,
each row to the board's own) and B28 three times (the piano, the counter and the loudspeaker, cut
from the scan's mesh).

The Saloon's three floor patches (B29) take one mark off its floor's photograph: the band under
the lobby door's open leaf, with the unseen floor behind it. The floor is a herringbone field with
a border of straight planks and an inlay line along the wall, the mark lies on both, and no one
offset has a clean source that carries both. So it takes three rectangles. The field's comes from
the same field towards the room, seven repeats of the herringbone along its courses (0.8167 m; the
repeat is 14 texels of the photograph's 120 a metre, read off the correlation of the clean field
round the rectangle with itself moved). The border's comes from along the wall: for the stretch in
the open from beside the store door, and under the sideboard's end one rectangle carries field and
border together, two repeats of the field across its courses (1.3833 m), from under the same
sideboard. The config's notes give each measurement and what it does not settle (the open
border's source is greyer than the strip it replaces, and no offset there was a measured best).
Their order in `edits` is part of the result: the border's rectangle is listed after the field's
and lies over it where they meet, and the last lies over the two before it (the plan's test holds
the three rows in that order).

From 29 November to 3 December 2026 three more rectangles took a second mark off: that of a
loudspeaker that stood under the sideboard, with its cable. They are gone. The loudspeaker had
been left out of the room on this work's own reading; the founder was asked on 3 December and
answered that it is kept, so it is a thing (its note in the config) and the floor is as scanned
round it. On 6 December the founder chose to have its unseen back and sides drawn: its `rear`
entry does that from the set's revision 3, and the entry's note has the measurements and what
is not known. Measured with the floor step's own function on the flattened floor of the room's
seventh build, which was made before any floor patch, in memory: the three edits that stay change
11,850 of the floor's 1.3 million texels, all between x 5.03 and 6.08 and z -1.55 and -0.62; the
six changed 17,569; and the 5,719 between the two all lie in the three rectangles taken out (x 5.40
to 6.08, z -0.30 to 0.28), where the floor is that build's again, texel for texel. So of the
published files only the floor's two pictures change with them. The marks of three of the
sideboard's legs and the fixture in the floor beside them are as they were; the fourth leg's mark
lay inside the leaf's band and went with it.

## Proofs

`prove-grand-hall.py` (config against sources, 13 November 2026): the views from the config are
identical to the committed files (`views-walls.json` `11526451…a40a61`, `views-ceiling.json`
`bc496802…3814c9`), and 174 values read from `hall-spec.ts`, the survey scripts and the web
modules match the config exactly, including the canvases against `canvasveil.py`, the detail grid
against `project-detail.py` and `pack-detail.py`, and `survey.outputs` against `build.sh` and the
`pack-*.py` literals. Three values are no longer compared because master's web model no longer
holds them as numbers (each window's `sunLimitDeg`, the main door recess's `leafPlane` and its
opening); the build reads none of them.

`prove-build-identity.py --static grand-hall.room.json --manifest <the twin's manifest.json>` (or
`SURVEYED_ROOMS_MANIFEST`): 138 checks, none different. Every table the steps derive from the
config equals the old scripts' literals, including on the real manifest the 49 stations' positions
and gains bit for bit (and `project.stations()` gives the same list with the room's `STATION_IDS`
as it does as written), the floor's 3.2 million texel positions and the dome's 3.1 million texel
positions and normals bit for bit, the atlas layout and write order, the relief job, the
projection arguments per surface, and every global the driver points at the room in
`bestview.py`, `canvasveil.py`, `project-detail.py` and `pack-detail.py` (each wall's origin, u
axis and normal as float arrays, bit for bit). It also compares `build.sh`'s scripts, in order,
with the driver's sub-commands, in order, the steps each holds to one BLAS thread, and the commands
a pinned publish runs. It notices a
changed occluder, patch, floor scale, atlas order, relief order, projection argument, wall
visibility limit, canvas, detail grid, station or elevation top.

`tests/test_gh_scripts.py` (T2): on synthetic inputs at the real views' sizes, the old scripts
and the driver's steps give identical files throughout: all twelve tiles' corner fixes; the end
wall's labels (four stations label it, 9,212 seams, 11,220 blocks swept), its 2.5 mm and 5 mm
orthophotos (6,922 seam equations, 1.4 million texels in the seams' membrane) and its canvas
report; the ceiling, the dome's texels and the floor at 30 px/m; the window glass and layers; the
atlas PNG and WebPs (the end wall from its 2.5 mm orthophoto, the others from a 5 mm blend), again
with `--alpha-from`, and again with a canvas's field; the four relief maps and the GHR1 file (byte
for byte, both through the same meshoptimizer); the ceiling and dome WebPs; the flattened floor
and its WebPs; the end wall at 2 mm, and the 459 detail tiles with their index (three all-glass
tiles of the window wall left out by both). The whole-tree comparison then finds no file
different. `SURVEYED_ROOMS_OLD_SCRIPTS` points the old side at another commit's export of
`tools/grand-hall-survey`, to set this checkout's steps and seams against that commit's scripts.

Real data, the Grand Hall's end wall (14 November 2026): the twin's manifest, its 49 panoramas, the
1024 depth maps and the rendered positions, through `tools/grand-hall-survey` as it stood on master
before any seam and through the driver's steps with this checkout's scripts, both with BLAS at one
thread. The corners step gives identical corrected positions for all 12 tiles of the four walls
(55,104, 24,790, 37,364 and 22,787 texels moved on the window, door, end and fireplace walls). The
end wall's labels are identical in all 21 arrays, and the two `labels-end.npz` files are the same
bytes (45,419 blocks labelled from 35 stations, 8,763 seams). Its photographs are identical in both
tiles' 2.5 mm and 5 mm orthophotos (2,881,261 of 2,882,987 texels coloured from 39 stations, 4,820
seam equations). That is 43 arrays in 19 files with none different, and the run reports agree
apart from their timings. On the machine that ran it the labels took 6.0 minutes and 976 MB, the
photographs 2.1 minutes and 861 MB. On the morning of 15 November the end wall's canvas (its
report and five arrays) and its 2 mm image (its report and one array) were built both ways as well
and are identical, which makes 23 files and 49 arrays with none different.

Real data, stray texels (15 November 2026). The Saloon's fireplace wall stopped in its labels: of the
868,824 covered texels of `wall-fireplace-0`, two (row 1121, columns 12 and 13, below the floor line
at the wall's left end) hold points 0.74 / 1.64 mm and 1.75 / 3.63 mm off their centres, 2.45 m and
5.82 m behind the camera, where the view's slab runs from 0 to 2 m in front of it: the floor, seen
edge-on. Every other covered texel of the Saloon's 16 tiles lies within 0.19 mm of its centre, and
every one of the Grand Hall's 12 tiles within 0.42 mm (nearly all within 0.16 mm, 1/32 of a texel).
With gate B24 the corners step left the two out and the wall was labelled (27,357 blocks, 5,061
seams); the Saloon's twelve walls were then labelled and coloured, each process under 1 GB. With
this change the driver's corners step was run again on the Grand Hall's 12 real tiles, twice, and
both times wrote the 12 corrected-position files master's script writes. Those two runs computed
the 12 corner files and nothing else. The comparison they print (23 files and 49 arrays, none
different) also holds the end wall's other 11 files, which are that morning's results and were not
computed again: its labels, photographs, canvas and 2 mm image stand because only the corners
step's code changed after them.

Real data, the record (16 November 2026). The Saloon's `build/survey.json`, written by `publish:1`
in the work directory of its best-view build (12 walls, a 4096 x 2304 atlas, 288 detail tiles), was
read by the web's own parser: one test beside `survey-record.test.ts` on the web's branch, calling
`parseSurveyRecord` on the file as written. It took the record (40,999 bytes, SHA-256
`4fca8c2e641d22824bc821b8d944142443f8e5004c6cab53ed21772935fe4518`), and as controls refused the
same build's version 1 record ("schemaVersion is 1; this reader reads version 2") and this record
with `detail/index.json` put back among `files` ("Invalid key in record"). The parser reads the
record only: that the files it names are the ones in the folder, with those sizes, is the
loader's to check in a browser, and that record was built with a borrowed meshoptimizer (gate
B22), so it is a proof of the record's form and not a published room.

Real data, the ghosts above the Saloon's pediments (16 November 2026). The best-view walls of the
Saloon carried, in the plain plaster above every pediment, outlines like a displaced copy of the
pediment's top; the blend's plaster was clean there. Measured on the fireplace wall's 5 mm
orthophoto, in sRGB levels of luminance, over plaster only (relief under 10 mm): round the middle
pediment (u 2.72 to 5.08 m, v 2.92 to 4.12 m; 83,183 texels) the mean step between neighbouring
texels was 0.807 against the blend's 0.177, and 23.4 of every 1,000 neighbouring pairs stepped by
more than 4 levels against 1.3; over the plaster above all three pediments (u 0.3 to 7.5 m, v 3.3
to 4.3 m; 280,344 texels) 0.504 against 0.144, and 12.4 against 1.4.

- Where: the pediment stands 90 to 322 mm proud of the plaster. Three stations 1.4 to 1.65 m off
  the wall and 1.46 m high label 85% of the box; from them the pediment's top hides the plaster
  up to half a metre above it, which is where the outlines are.
- Not the visibility test. Rays from each of eight stations to the box's 113,190 texels against
  the mesh dump (Moeller-Trumbore, the measuring scripts' `cast`; no depth map) agree with
  `bestview.visibility` on 98 to 99% of them. The rest are the test's own allowances: 376 to 2,645
  texels passed though a ray is blocked, by 21 to 124 mm and always under its tolerance, on the
  pediment's own mouldings; 872 to 2,413 hidden by its 3 x 3 minimum. The 1024-texel depth maps say
  what the mesh says.
- Not the seam levelling. Coloured again from the same labels with the global adjustment and the
  local blend off, the box's plaster kept its outlines: 23.3 pairs in 1,000, mean step 0.739.
- The mesh's outline. The scan's mesh (330,200 triangles for the building, about 800 in reach of
  the box) draws the pediment smaller than the panoramas show it. From each of the three near
  stations, 1,186 to 1,424 plaster texels that the station sees by the mesh show in its panorama
  the pediment's dark edge (under 85% of the station's own clean plaster), on both flanks of the
  arch, so it is not a shifted pose; from the two stations 3.5 m off, 54 and 60; from one 5.7 m
  off, none. Every one lies within 9 cubemap texels of the pediment's outline in its station's
  depth map (99% within 7). Another 193 to 920 a near station show the glow of the lamp on the
  pediment (within 13 texels).
- Why one station a block prints it. On the plaster blocks a near station covers that carry its
  rim, its Laplacian energy is 7.7 to 12.8 against 0.29 to 0.38 on its other plaster blocks, so its
  data cost there is the least of any station's (median 0.0), and the labels' occluder test, which
  compares block means, kept it in 72 of 74 such blocks. The blend's consensus pass weighs the same
  texels down in each of some twenty stations, whose rims fall in different places.
- The cure is gate B25, and the Saloon's margin is 50 mm. Measured on the box with the gate's own
  functions: a margin of 20 mm still leaves 6, 0 and 16 of the three near stations' rim texels and
  388, 111 and 3 of their glow texels; 30 mm leaves no rim texel and 178, 19 and 0 of the glow;
  40 mm leaves 33, 0 and 0; 50 mm leaves none. So 30 mm is the least that clears the pediment's
  edge and 50 mm the least that also clears the lamp's glow. At 50 mm the margin takes 10,349 to
  11,952 clean plaster texels out of each near station's 63,000 to 67,239 on the box (5,412 to
  6,257 at 30 mm), which other stations then colour.
- After, the fireplace wall labelled again at 50 mm (27 stations, 1,737,186 valid texels). Of the
  rim texels of the seven stations measured, the labels gave 705 to their own station before and
  none after; of their glow texels, 404 and none. The box coloured straight from the labels (each
  texel from its label's station, one sample, no feather and no levelling, so that only the labels
  differ): the mean step on its plaster fell from 0.876 to 0.316 and the pairs stepping by more
  than 4 levels from 19.6 to 6.7 in 1,000; what is left lies along the unlevelled seams and
  within some 15 cm of the pediment itself. 3,617 texels of the wall (0.21%) took a doubtful view,
  555 of them in the box. The statistics took 109.1 s against 80.5 s (the step 2.9 minutes against
  2.3), at the same peak memory (784 MB against 788).
- Which view, where a block's ranked stations have none clear (19 and 20 November 2026). The
  labels above gave such a texel the first of its block's six ranked stations that saw it at all.
  The near stations lead a block's ranking and are the ones whose panoramas show the thing's edge,
  and a wall here has up to 27 stations, so a clear view from one of the other 21 was passed over
  and the rim could be printed again, right beside the thing. Measured on the labels of the
  Saloon's twelve walls made that way (50 mm; 8,548,148 texels): 41,787 texels took a doubtful
  view, and for 1,367 of them a station outside the six had seen the texel clear (420 of 3,118 on
  window-rear-end, 323 of 8,292 on rear, 226 of 9,068 on front, 180 of 4,467 on fireplace, 156 of
  8,317 on fireplace-rear-end, 51 on window, 11 on window-front-end, none on the other five). The
  reports' own counts were 563 higher over the twelve walls: views given from outside a ranking
  that were in fact clear. Two steps answer it.
  - First, a texel that none of its block's six ranked stations saw clear takes the first station
    of the block's sequence that did (`clear_views`), whichever station that is. The sequence
    (`block_sequence`) is the one the second step asks: the ranked six, then every station by how
    much of the block it saw at all. As first merged (#452) this step had an order of its own,
    `whole_order`: the block's other candidates by data cost, then the rest by how much of the
    block each saw clear. The release lead's second ruling replaced it with the one sequence,
    because that is the simpler code and the closest to the first build; the Saloon's walls could
    not tell the two orders apart (below). Its guard for a block without a label went with it:
    such a block borrows the nearest labelled block's ranking in the sequence, as it does for a
    doubtful view.
  - Second, only a texel that stations saw, and none clear, takes a doubtful view. Which one was
    settled on real walls, and not as first written. As first written (19 November) it was the
    view that passes farthest from the occluder's outline in its station's depth map, chosen on a
    synthetic wall (a pediment 0.3 m proud and a pilaster 0.15 m proud, the mesh 2 cm short, 7
    stations, 1024 depth maps, 50 mm). There the texels whose label's panorama shows a box were 99
    without the margin, 211 with the first step missing and 51 with both steps; 49 of the 51 have
    no seeing station with a clean photograph at all (45 doubtful views and 4 clear ones), one is at
    a corner where the outline distance misorders two stations, and one is a near station's view
    that the 16-texel cap counts clear. The Saloon was then built twice from the same inputs, with
    the first step missing and with both (20 November), and its walls did not bear the second step
    out.
    - The labels were exactly what the change foretold: the same statistics on every wall, the
      second build's texel labels equal to a forecast made from the first build's arrays on all
      8,548,148 texels, no doubtful texel with a clear view from any station (1,367 before), and no
      texel a station saw left without a label (237 before).
    - The photographs were worse where the second step acted. Every texel whose station changed
      was set, in each build's own photograph, against its clean surroundings
      (`measure/walls/compare_builds.py`; 12,910 such texels are left to be seen, outside the
      config's patches). Where a doubtful view became a clear one (487 texels) the dark texels fell
      from 75 to 53. Where one doubtful view became another (12,340) they rose from 1,021 to 1,495,
      the texels more than 12 levels off from 1,631 to 3,168, and 5,228 texels moved farther from
      their surroundings against 3,429 nearer, over the eight walls the step touched. A new dark
      band about 38 cm by 5 cm (466 texels) stood on the window wall's plaster where the first
      build was clean. The measure is loose beside mouldings, where it calls 14 in 100 clean
      texels dark and 26 in 100 off: these are the same texels against the same surroundings in
      two builds, not absolute counts.
    - The noise. The same texels as pairs (worse / better / as they were, with the exact sign
      test on those that changed), where one doubtful view became another: dark 841 / 367 /
      11,132, off 2,295 / 758 / 9,287, farther from their surroundings by more than 2 levels
      5,228 / 3,429 / 3,683. A patch of texels that changes station changes together, so texels
      are not independent pairs and those counts overstate the evidence. With the patch as the
      unit (the connected patches of every texel whose label differs, 313 of which hold such a
      texel; a patch is worse where more of its texels of this kind turned worse than better):
      dark 48 / 31 / 234 (p 0.07), off 123 / 51 / 139 (p 0.00000005), farther 171 / 98 / 44
      (p 0.00001). So what is beyond chance is that the step pushed texels off their
      surroundings, patch after patch; the rise in dark texels is within chance by patch, and 495
      of its 841 are the window wall's. Wall by wall the patches are few (8 to 118) and five of
      the eight walls pass 0.05 on a judgement or two: the fireplace wall (off 41 / 17, farther
      62 / 35), its front end (farther 7 / 0), its rear end (off 10 / 1, farther 11 / 2), the
      window wall (off 22 / 8) and its rear end (farther 10 / 2); on no wall is the second build
      the better beyond chance. Where a doubtful view became a clear one (the first step; 65
      patches): dark 4 / 11 / 50 (p 0.12), off 9 / 13 / 43 (p 0.5), farther 22 / 33 / 10 (p 0.2).
      That is a gain by texel (dark 15 worse, 37 better) which by patch is within chance. And the
      control, what two builds do to a texel that neither moved: of 139,547 clean texels within
      reach of the texels judged, whose station is the same in both, 270 turned dark and 253
      stopped being (p 0.5), 396 turned off and 643 stopped being, 2,093 moved farther and 2,987
      nearer. The second build's untouched wall is, if anything, slightly nearer its
      surroundings, so the changed texels' loss is not a drift of the whole photograph. Wall by
      wall the control does lean (the rear wall's untouched texels moved farther, 263 against
      169; the window wall's nearer, 458 against 198): the two builds level a wall a little
      differently, so a wall's split is to be read beside its own control's.
    - What the study supports. Every doubtful texel was then sampled from every station that saw
      it, and each view judged against its own station's clean wall beside it, which leaves
      exposure out of the dark judgement (the study script of 20 November, kept beside the
      builds; `measure/walls/doubtful_rules.py` is its committed successor, with fewer rules and
      so another set of texels judged under all of them. 28,250 doubtful texels left to be seen,
      15,974 of them judged under every one of the study's eleven rules). Three things are
      measured. Whichever rule picks the view, it shows the thing's edge about as often. Dark
      and off in 1,000, and the texels taken from a station other than their block's own: the
      first build's rule 49.8, 70.2 and 5,365; the farthest view 51.8, 71.2 and 12,221; the first
      build's sequence behind a floor of 10, 20 or 30 mm of clearance 49.8, 50.0 and 51.9 dark;
      the first step's own order asked for a doubtful view too (`order`) 49.6, 68.1 and 5,365,
      and behind a floor of 20, 30 or 40 mm 50.5, 51.8 and 53.8 dark (9,777 from another
      station at 40 mm); the block's own station, else the farthest, 50.4, 66.7 and 5,365. So
      `order` is within noise of the first build's rule: the study cannot tell the two orders
      apart. A view's clearance says little above 10 mm (dark in 1,000 of all
      the views judged: 309 under 10 mm, which is 427 views; 86 at 10 to 20 mm, 74 at 20 to 30,
      63 at 30 to 40, 71 at 40 to 50), and a station's distance says far more: 604 from under
      1.5 m, 525 at 1.5 to 2.5 m, 278 at 2.5 to 4 m, 105 at 4 to 6 m and 42 beyond 6 m (131,172
      views). And the rules differ in how many texels they take from a station other than their
      block's own: 5,365 for the ranked station, 12,221 for the farthest view. The reading these
      support, which is a reading and not a thing measured: a texel-sized island of another
      station's picture is not levelled with its neighbours as a block is, and that is what
      shows. The band on the window wall fits it: in the first build 529 of its texels came from
      a station almost square to the wall (a ray of 6.1 m, cosine 0.96, 33 mm clear at the
      median), and in the second 539 came from one far along it (8.8 m, cosine 0.79, 36 mm), a
      frontal view given up for three millimetres. Nobody has yet levelled the islands and
      looked again, which is what would prove it. And no rule of this kind comes near the best
      choice a texel could have (31 dark in 1,000 against 50: the view nearest its own station's
      clean wall, which takes 13,856 texels from another station). That would take a rule that
      reads the photographs, a vote across each texel's views with the seams levelled at the
      scale of a texel: a later piece of work (T-740).

    So the second step is the first build's own again. The acceptance set for it (20 November)
    was that among rules within noise of each other on real walls the simplest wins, and by the
    study's count no simple rule is the better on the rim. A texel takes the first station of
    its block's sequence that saw it (`block_sequence`): the block's ranked stations (a block
    without a label borrows the nearest labelled block's), then every station by how much of the
    block it saw at all. That second part is a stable sort in which a tie goes to the earlier
    station of the stations' own order, so a build made again is the same build. Run on the two
    builds' own arrays, the rule gives the first build's view on every one of the 40,420
    doubtful texels that had one (of 40,520), and the second build's clear views everywhere else.
    Which of two equally near labelled blocks a block without a label borrows from is the
    choice of SciPy's distance transform: the same for a given SciPy, following no simple rule,
    and not pinned here.
    - The third build (20 November), made with this rule and the first step as merged. Its
      labels against the first build's: 1,813 of 8,548,148 texels differ. 1,367 doubtful views
      became clear ones (the first step), 209 clear views became another station's clear view,
      137 holes took a clear view and 100 a doubtful one; no doubtful texel that had a view
      changed it. Against the second build 20,504 texels differ,
      each one doubtful view for another: every clear view is the same. Its photographs against
      the first build's, on the 570 changed texels left to be seen that can be judged (worse /
      better / as they were): dark 15 / 39 / 516, by patch (138) 4 / 14 / 120 (p 0.03); off 70 /
      64 / 436, by patch 30 / 25 / 83 (p 0.6); farther 229 / 214 / 127, by patch 51 / 64 / 23
      (p 0.3). The control, 92,603 clean texels: dark 203 / 195, off 311 / 473, farther 1,466 /
      2,222. The band on the window wall is gone: in its window no texel differs from the first
      build's by more than 6 levels. One wall stands out by patch: the fireplace wall's front
      end, off, 8 patches against 1 (raw p 0.04; by texel 22 of 30 against 2), while its own
      control leans the other way (61 against 183). Tested raw at 0.05, eight walls by three
      judgements would name some wall by chance about one time in four on these walls' patch
      counts (0.28, the 24 tests taken as independent; 14 of them cannot reach 0.05 at all, and
      were the tests continuous it would be 0.71: `measure/walls/raw_bar_chance.py`). After
      Holm's correction over those 24 tests this one does not fail (p 0.94). Its texels are of
      one kind, the 209 whose clear view changed station
      (83 judged: off 26 / 4 / 53, by patch 10 / 2 / 15), but that pooled count is this wall's
      own again: 22 of the 26 and 8 of the 10 are its, and the other walls give 4 / 2 by texel
      and 2 / 1 by patch, too few to judge. None
      of their block's six ranked stations saw them clear; the first build's sequence gave them
      a clear view all the same (from the six that saw most of the block at all); the first step
      as merged gave them the first station of the block's whole order that saw them clear, and
      past the ranked six that order was the block's remaining candidates by data cost, then
      the other stations by how much of the block they saw clear. On the fireplace wall's front
      end they are one row of 45 texels above a cornice, beside a band no station coloured.
      Forecast on the label files before anything was built (`forecast_labels.py`): were the
      first step to use the second step's sequence (every station by how much of the block it
      saw at all), all 209 would keep the first build's station, 1,130 of the 1,367 and 133 of
      the 137 would keep the third build's, 241 would take another clear station, and every
      other clear texel of the room would be as it is.
    - One sequence for both steps, and the fourth build (20 to 22 November). The release lead
      ruled that the first step ask the second step's sequence. Not because of that one wall:
      tested as it should be it does not fail, and the study cannot tell the two orders apart. On
      the criterion itself: one sequence is the simpler code (`whole_order` and its guard go),
      and it is the closest to the first build: it gives the first build's station on every
      texel the first build gave a clear view, and on every doubtful texel that no station saw
      clear; the 1,367 doubtful texels that some station saw clear take a clear view instead,
      and the 237 the first build left without a station take one. It came with a test stated
      before the build: on the texels whose
      clear station would be new (neither the third build's nor the first's), the fourth build
      against the third, by patch (the connected patches of those texels themselves), one-sided,
      on each of dark, off and farther; were any under 0.05, or a defect seen in their crops, a
      narrower rule would ship instead (a texel keeps its sequence's first station where that
      station saw it clear). The forecast was written down before the build
      (`forecast_labels.py`: 450 texels to differ from the third build, 209 back on the first
      build's station and 241 new; 1,604 from the first, none of them one clear view for
      another), and the build's labels are that on every wall (`labels_diff.py --expect`). The
      test: 80 of the 241 can be judged, in 44 of their 78 patches: dark 1 worse / 1 better (p
      0.75; with 2 patches that changed, dark could not fail at all), off 4 / 1 (p 0.19),
      farther 18 / 14 (p 0.30). By texel, which overstates, off is 9 / 2. For the crops
      (`measure/walls/unlike_reference_crops.py`) the 241 lie in 40 clusters: a cluster is those
      in one connected region of the 241 grown by 8 texels each way, so it is not the test's
      patch. Each was cut, first, third and fourth build side by side, and the 15 that changed
      most looked at (178 texels; the largest a row of 51 above a door case on the front wall,
      at most 18.3 levels from the third build): no defect, the two builds alike at the scale of
      a texel; the rest changed by 20 levels at most. So one sequence stands. The 209 that went
      back: off 2 patches worse, 10 better.
      The fourth build against the first, the room as it is to be published. No clear view
      changed station. The three walls whose labels are the first build's (the fireplace wall's
      front end among them) have its photographs array for array: every array of their
      photograph files, 5 of 5 each (`labels_diff.py --photographs`). Of the 575 changed texels that
      can be judged (132 patches): dark 5 worse / 12 better, off 23 / 23, farther 42 / 62. By
      wall and judgement, with Holm's correction over the 18 tests: none fails, and the least
      raw p (0.125) is a wall the better on dark. The window wall's band is still gone, and the
      window wall's rear end keeps the first step's cure (dark 0 patches worse, 4 better). The
      control, 87,024 clean texels: dark 87 / 116, off 208 / 266, farther 921 / 1,105.
      What this bar can and cannot say. A wall fails where more of its patches turned worse than
      better and the sign test by patch passes 0.05 after Holm's correction over every wall and
      judgement tested, or where its crops show a defect. With the 18 tests of the fourth build
      against the first a wall needs ten patches all one way to fail, so for a wall with fewer
      the crops are the only check. Read raw at 0.05 those 18 tests would name some wall by
      chance about 0.15 of the time on their patch counts (10 of them cannot reach 0.05 at all;
      `raw_bar_chance.py`). And the test on the 241 could hardly have failed either: its dark
      arm could not. A patch that holds texels of two classes
      counts in both, so the classes' pooled tests are not independent. The control is counted
      by texel, from overlapping windows, so its p values are lower bounds and no test;
      `compare_builds.py` prints, beside each wall, the chance of its split were patches to turn
      worse at the control's own share. Between the third and fourth builds that share is not a
      half on the fireplace wall's front end (off 183 worse, 61 better of 3,543 clean texels):
      45 labels there changed the levelling of 1,637 texels of a 0.8 m window by more than 6
      levels, and the measure cannot say which levelling is right.
    - The former holes. The first build's sequence stopped at the six stations that saw most of
      a block, and so left 100 texels that a station had seen, none clear, without a label
      (fireplace 10, fireplace-rear-end 6, fireplace-rear-return 1, front 17, rear 64,
      window-front-end 2), which the atlas step filled from their neighbours. (A block's six
      ranked stations do not see 6,169 of the 40,520; the six that saw most gave 6,069 of those
      a view.) The longer sequence gives each of the 100 a view, from a station at place 12 or
      later. View against fill, each set against the texel's clean surroundings: 64 of the 100
      lie under a patch of the config and are never seen, and of the 36 left only 10 have enough
      clean neighbours to be judged. On those the view is dark on 4 and off on 5, and so is the
      fill; the view lies 19.8 levels from its surroundings at the mean and the fill 34.7; the
      view is the nearer by more than 2 levels on 5 and the fill on 1. The fill wins on no wall,
      so the longer sequence stays: on a sample of ten (a sign test of 5 against 1 is p 0.2).
      Looked at cluster by cluster, third build beside the first build's fill (nine clusters
      hold the 36), neither draws the eye: each lies along a moulding's edge. The other 64 are
      hidden only by the patches of the Saloon's edits; a build without them would show them.
      Built (the fourth build against the first, every one of the 237 texels the first build
      left without a station, 137 of which took a clear view; `compare_builds.py`): 125 lie
      under a patch and 73 can be judged, in 8 patches: dark 1 worse / 0 better, off 2 / 0,
      farther 2 / 4; by texel dark 4 / 0, off 4 / 0, and the view the nearer its surroundings
      on 41, the fill on 14. The nine clusters look as they did in the third build, whose
      stations for them they keep.
    - The synthetic wall says the opposite, and its count is no bar for this step any more. The
      texels whose label's panorama shows a box are 113 with this rule, against 51 with the
      farthest view, 99 with no margin and 211 with the first step missing: by that count this
      rule is worse than no margin at all. Texel by texel against no margin: 69 of the 113 show
      the box there too, from the same station; the other 44 all lie in blocks that the margin
      ranks differently (28 of them in blocks whose own label changed; 43 are doubtful views and
      one a clear one). None was a hole without the margin and none is left unexplained. The
      margin changes what a ranking is made from, since a station's cover of a block is its
      clear cover: 251 of that wall's 475 blocks rank differently and 95 take another label,
      while 418 of the 499 doubtful texels keep the station they had without the margin. Of the
      99 without a margin, 69 are those carried over, 8 no longer show the box (2 by a clear
      view, 6 by another doubtful one) and 22 show it from another station; another 22 are new.
      With the margin the labels' glare test rejects 31 views and changes the choice in 25
      blocks of that wall, which has no glare, and none without it: false rejections, and real
      ones. Whether they put a box on any texel is not shown. 41 of the 44 lie in those 25
      blocks, all 22 new ones among them, but so do 103 of the 113 and 449 of the 499 doubtful
      texels: that is the base rate, and no evidence. The test of it is a margin run with the
      glare test held to its decisions without a margin (T-740). (On the Saloon the test rejects
      fewer views with the margin than a build of 15 November did without one, 188,951 against
      209,555; those builds are five days of the tools apart, so the count is not a controlled
      one, and a net count can fall while false rejections rise.) Elsewhere on the synthetic
      wall the margin earns its keep: the labels' depth sweep is out by 0.0 mm at every
      percentile with it, against a median of 1.2 mm and 3.9 mm at the 95th without (over 144
      blocks against 155, so not the same set), and the seams fall from 91 to 71. (The Saloon's
      seams rise with the margin, 26,475 to 28,970 over its twelve walls, and its sweep does not
      move, against that same build of 15 November and so not controlled either: what the
      margin buys there is the clean plaster above the pediments, measured above.) That wall's
      panoramas are drawn from the true geometry with one exposure and exact poses, so there
      another station's picture costs nothing and a view's clearance is all there is to choose
      by; on the Saloon's photographs the farthest view measured worse (above). The two worlds
      disagree and the real one decides. What the synthetic one can prove is kept, as gates and
      with no bound loosened: no doubtful texel that any station saw clear, no plain texel that
      shows the pier (exactly 0), and a margin of 0 that changes nothing.

    A rule for this step is to be judged with those scripts on a real room's builds before it is
    changed again: forecast on a build's saved statistics (`forecast_labels.py`), built, its
    labels checked against the forecast (`labels_diff.py --expect`), and only then its
    photographs judged (`compare_builds.py`), any test of one class of texels stated before the
    build.
- A known cost: the junctions (found in this gate's review, 19 November 2026). The margin's
  allowance for slope is the wall's own. Where another surface meets the wall in a concave
  junction (the floor, the ceiling, a side wall, a pilaster's flank), that surface stands nearer
  beside the ray by what its own slope explains, which for a station that faces the wall is far
  more than the allowance: it counts as an occluder and the view is left out, though nothing is
  hidden there. In an empty synthetic room (a box of 6 x 4 x 3 m with no occluder, so every view
  left out is wrongly left out; 7 stations, 1024 depth maps, 210,000 views of one wall on a 2 cm
  grid) a margin of 50 mm left out 1,054 views (0.50%), every one within 5 cm of a junction with
  the floor, the ceiling or a side wall (7.8% of the views in that band) and 1,002 of them from
  stations within 37 degrees of head-on; 80 mm left out 3,286 (1.56%), within 10 cm; and 200 mm,
  the most the schema allows, 4,904 (2.34%), within 20 cm. None of the three left out a view
  0.2 m or more from a junction. The band grows with the margin. Such a texel goes to a more
  oblique station, which is softer, or, where every station faces the wall, keeps a doubtful
  view. The margin is not changed for this: the Saloon's 50 mm was measured with the margin as
  it is defined. The method it follows masks a view at depth discontinuities only, which a
  crease is not; seeding the margin there would spare the junctions.
- The lettering is not worse. The margin also takes views beside everything else that stands
  proud (the columns between the boards, the shelf above them, the mantel clock: 7 to 13 cm), so
  17.8% of the wall's texels changed station. The commonweal board coloured from each set of
  labels as `project-walls.py` samples it (2.5 mm, no feather, no levelling): over its lettering
  (u 3.60 to 4.10 m, v 2.33 to 2.75 m) the mean |Laplacian| of luminance is 39.29 before and 39.32
  after, the mean step 13.12 and 13.14, and 0.75% of the samples differ (one block); over the
  whole board (to v 1.75 m) 23.57 and 22.94, the difference lying round the clock at its foot.
- The Grand Hall: its config gives `bestview.OCCLUDER_MARGIN` the script's own 0.0 and its plan
  still prints an empty ledger. On real data, 18 November, with this change's code as it then
  stood: the driver's labels and then its photographs of the hall's END wall were run again on
  the twin's panoramas and distance maps. That computed 7 files and 31 arrays anew (the labels'
  report and their file of 21 arrays; the photographs' report and the two tiles' 2.5 mm and 5 mm
  orthophotos, 10 arrays). They were compared with what master's scripts gave before any seam,
  together with 16 earlier files from steps this change does not touch (the 12 corner files of
  13 November, and the canvas's and the 2 mm image's reports and arrays of 15 November): 23 files,
  49 arrays, none different (every array bit for bit; the run reports less their timings and
  memory). After the review's changes to the margin's labels (19 November), `label-views.py` was
  set against the reviewed one on a synthetic wall with 7 stations, with the margin absent and
  with an explicit 0.0: the same 21 arrays and report, and the same bytes in the file. On 20
  November the real END wall was run again twice, its labels and then its photographs: with
  those changes, and with the doubtful view's sequence settled and the first step still as merged
  (T-739; on the synthetic wall that rule's labels file is the same bytes once more, the margin
  absent or 0.0). Each time: 23 files, 49 arrays, none different, after the labels and again
  after the photographs. On 22 November it was run once more, with one sequence for both steps
  (commit `2e410bed`, whose tools are this change's): 23 files, 49 arrays, none different, after
  the labels and again after the photographs; and that day on the reference machine T0 62
  tests, T1 and T4 91, T3 16, none failing and none skipped.
  On 18 November on the reference machine, with the twin's manifest and an installed checkout's
  meshoptimizer: T0 52 tests, T1 and T4 54, T3 16, none failing and none skipped. T2 was not run
  again; the real END wall is the stronger form of what its label stage shows.

Not yet proven, because it needs the whole build twice (hours of sub-commands on the shared PC):
identity on the real panoramas and mesh, end to end, including the depth renderer
(`render-depth-room.mjs`, so far only syntax-checked), the other three walls' labels and
photographs, the real atlas and the real detail tiles. Without a publish folder neither build pins its alpha, so the two trees
are compared with each other; the walls' run reports are compared less their timings and memory.
To prove it:

    bash tools/grand-hall-survey/build.sh <work-old>
    python -X utf8 tools/surveyed-rooms/build-room.py tools/surveyed-rooms/grand-hall.room.json <work-new> \
        --inputs-from <work-old> --expect-legacy
    python -X utf8 tools/surveyed-rooms/prove-build-identity.py <work-old> <work-new> \
        --published packages/web/public/rooms/grand-hall/survey-2026-07-11

The new tree takes the old one's manifest, mesh, mesh dump and panoramas (they are inputs, and
must match before anything is compared) and renders its own depth maps, so the 49 depth maps are
compared as outputs. The prover exits 0 only when every file was compared and is identical, 1 on
any difference, and 2 when everything compared is identical but some files were linked rather
than compared (`--reuse-depth`, or a file that is the same in both trees). If the depth maps
differ, check whether SwiftShader renders deterministically: render two stations' maps again
with the old script into a scratch copy and compare them with the old tree's. Then prove the
Python steps on their own with a second new tree built with `--reuse-depth`; its exit status 2
says that the depth maps were linked, not proven.

`build.sh` calls `python3`, which in Git Bash on Windows can be the Microsoft Store stub: put a
real Python 3 first on the PATH as `python3`. If the two trees match each other but not the
published files, the library versions have drifted (Pillow/libwebp, meshoptimizer), which is a
separate finding. The surface renders' run-to-run determinism (SwiftShader) is not established
either. `--digest` keeps a tree's digests, so both trees need not be kept.

## Tests

    cd tools/surveyed-rooms/tests
    python -X utf8 -m unittest test_static                 # T0, under a minute
    python -X utf8 -m unittest test_units test_gates       # T1 and T4, about a minute and a half
    python -X utf8 -m unittest test_small_room             # T3, about four minutes
    python -X utf8 -m unittest test_gh_scripts             # T2, about twenty-five minutes in all

T2 keeps each stage's results in the scratch folder, so its tests can be run a few at a time
(`python -m unittest test_gh_scripts.MiniGrandHall.test_02_labels`); its longest stage is the
atlas (about six minutes for four packings). T0 also covers the sub-commands: the list and its
ids, one run alone and recorded, and `--resume` skipping what is done, running again what
changed or failed, trusting nothing after a config change, and knowing a command again when
Windows spells its interpreter's path another way (`python.EXE` to one shell, `python.exe` to
another: a build begun from the first used to run again from its start when picked up from the
second). And the record
(`test_static.SurveyRecord`, on stand-in files): the Saloon's and the Grand Hall's records pass
`record_faults`, twenty-one spoiled records are each refused for their own reason, an open segment
is named, and publishing copies `survey.json` for the Saloon, none for the Grand Hall, and nothing
at all when the record would be refused. For the Saloon's things the stand-ins are the things
step's own files, made by running it on a made-up scan that holds a box where each thing stands:
the record's `things` block is then read against those files (counts, bounds, the reader's own
refusals of the mesh), a room without things has no such key, twenty-three spoiled blocks are each
refused, and a publish is refused, with nothing copied, when a thing's file, the config's entry or
the report is not what the step left. The Saloon's loudspeaker stands under its counter, so its
stand-in lies in the counter's own box: the counter's first drop box leaves it to the thing it
is. Its rear is drawn, so its stand-in is a cabinet that stands on the floor across its cut (a
front, two sides and a top, no back), and the record's `repair.rear` is read against what the
step did there. The counter's stand-in also holds the face its legs take
their picture from (a board that wears a made-up picture laid flat, since a template without
one is refused), so the step rebuilds them there, and the record's `repair.legs` is read
against what it did (the piano's and the loudspeaker's `repair` have no such key, and only the
loudspeaker's has `rear`). T0 also holds
the config's `things`
to the room (`CheckRoom`: each refusal of the schema and of the checker by its own words, a box
that a wall of the outline runs through though all its corners are inside, the reflection of a
mirror's kept side; a thing's `rear`: each refusal by its own words on the Saloon's loudspeaker,
its counter with its legs refused one, and the checker's line and the plan's row for it;
and a thing's `legs`: each refusal by its own words on the Saloon's counter,
on a thing before two walls a leg held in plan to both its boxes and to a mirror on its
other wall, and on both two legs that stand in one another at the floor, at `top`, at both,
or between the two alone (one that crosses another, and one that leans past it and never
crosses), by their place along the wall and by their depth, where legs that only touch are let
be), the
Saloon's loudspeaker to its place (its box inside the counter's first drop box,
so that no triangle is in both things; across the counter's mirror plane, with no mirror and no
hole closed of its own; no floor patch over its plan), the Saloon's plan (three B28 rows, the
counter's with its six legs, `things:1` last before the record, the six files among its outputs)
and every other room's list of
sub-commands unchanged.

T1 covers the things step's functions on small made-up meshes (`test_units.Things`): the cut by
the walls' boxes, the floor's triangles (the floor drawn up to a foot among them, and a leg's side
that stays), the faces the scan has no picture of, the drop boxes, a face given twice the other
way round kept once (the first, and before the pieces are measured), and the pieces by area, joined
across a texture seam; corners joined by distance wherever the mesh stands (a seam's two copies
0.2 mm apart are one, corners 3 mm apart never); a thing before two walls (what lies in both
boxes, its drop boxes read in the first wall's frame, its mirror on the wall the mirror names); a
texture position off its page refused; a triangle across a plane cut on it, a shared edge once,
whatever the order of the
triangles; a closed box cut and mirrored that is closed again, with its volume, its faces
outwards and no doubled corner on the plane; a small hole closed with a fan coloured from its
rim, a long loop and forking edges left; the legs (a plane held to some triangles cutting those
and no others, with no doubled corner, and refusing a list that is not one true or false a
triangle; the clear by a triangle's centre and its lowest corner, cut at `top`, a centre on a box's edge in
the box, with a mirror's reflection of the box; a rebuilt leg's shape, ring by ring, its faces
outwards and open at both ends; the template found among faces that are not it (one behind the
plane, one turned to the wall, one outside the box, one that leans on the plane with a corner
off it, small ones that look more than 45.6 degrees aside), its picture read at the
shares and heights the legs wear, its leg written as `0.0`, and each of the step's refusals: no
face; a place not covered, of those the legs wear and of those read every centimetre at three
shares (a gap, a waist and a slit up the middle between two of the legs' heights); two pages,
at the legs' heights or between them; a picture cut in two on one page, two skins, and a band
at one of the legs' heights alone, each not one flat picture, with the limit of 2 cm on the
face held through the picture's scale; and no picture at all; and through the build,
the legs last, the mirror's and the holes' own counts unchanged, no cap at the floor, the second
side's legs the first's reflections, and a thing without `legs` built without the stage); the
rear (a cabinet's outline at the cut read off its sheets, stood on the floor and carried back:
the scan's own part as the clear left it to the last bit, each strip on the scan's own corners
and on copies that keep their place and their picture, the fan on copies of its own, every
drawn face outwards, the whole closed but along the floor; an outline with shoulders and a
leaning side kept corner for corner, whichever way round the scan's triangles run; a cut
through the mesh's own corners, which cuts nothing; two sheets whose edges miss each other by
0.4 mm joined by a side of their own, whichever way it runs, and the whole closed behind the
cut; each of the step's refusals: nothing at
the cut, a triangle in its plane, a fork, pieces, a ring alone and beside the line, an end
short of the floor or under it, two ends at one place, an outline that hangs over itself or
lies along the floor; and through the build, after the holes and before the legs, the stages
before it unchanged, and a thing without `rear` built without the stage); the
pages packed side by side with v up, each in a gutter
of its own edge and holding only the thing's own texels; the mesh file
written and read back, with each of the reader's refusals and a mesh of no corners or no
triangles refused too; and the same bytes from the same scan.
T4 (`test_gates.Things`) runs the step as the build does on a made-up table, and on one with
legs: four legs in the file where the config puts them, the report's `repair.legs`, the plan's
row for four legs, for two and for one, a publish
that carries it and refuses a config whose leg has moved, the same bytes again, the same two
files from a template's leg written as `0.0`, and a template
the scan has no face for refused with no report left. And on a cabinet with its back to the
wall: its rear in the file where the config puts the cut and the back, a shard the scan had
behind the cut gone, the report's `repair.rear`, the plan's row, a publish that carries it and
refuses a config whose back has moved, the same bytes again, and a cut that crosses one
upright sheet alone refused with no report left.

T1 also covers the floor patch's function on made-up floors (`test_units.Floor`): inside the
rectangle less its feather the result is the source's texels exactly, at 100, 120 and 20 texels a
metre; outside it, and along its edge, nothing changes; each texel of the feather holds a fifth or
a sixth more of the source than the one before it; a patch whose source is another patch's
rectangle gets the floor as it was, whichever is listed first; of two that overlap the later lies
over the earlier; and a rectangle or a source off the photograph is refused. It also holds the
checker and the function to each other: the texels `roomlib.floor_patch_texels` gives are the
ones the function lays; `roomlib.floor_patch_least` is the fewest texels across with one at full
strength, at eight resolutions and both ways; the photograph's size the checker reads is the size
the floor is projected, published and packed at; a room's patches come in its config's order; and
the function refuses nothing the checker passes, on the second review's case (a source that ends
on a wall in metres and a texel past the photograph), on 3,000 random patches by the edges of
rooms whose photographs stop off their outlines, and on 1,500 whose source ends on a far wall,
where the checker refuses exactly the ones the function does. T0 holds a
`floor-patch` to the room (`CheckRoom`: each refusal of the checker and of the schema by its own
words; a rectangle that a wall of the outline runs through, one that ends on a wall, one that is
exactly a pier; a source a texel past the photograph, a rectangle a texel too narrow, a room with
no floor photograph) and refuses a config whose patch has no offset before the ledger reads it,
and the Saloon's patches without a floor photograph (`MalformedConfigs`). The Saloon's
plan lists its three rectangles in the config's order, each with its offset and its source (`Plans`).

CI runs T0, T1 and T4 in a job of their own ("Survey tools") whenever a change touches
`tools/surveyed-rooms` or `tools/grand-hall-survey`, because the room build runs the hall's own
scripts through seams and an edit to either folder can break the other, and whenever it touches
the web reader's `survey-record.ts`, whose four tolerances `publish.py` copies and T0 compares
(the step's other copies of the reader's rules are compared by nothing). There the cases that
need the twin's manifest skip themselves, and the run takes about half a minute (a hosted Linux
runner starts a process far faster than the Windows machine the times above were taken on). T2
and T3 are run by hand: they take about twenty-five and four minutes there.

Scratch goes to `SURVEYED_ROOMS_TEST_SCRATCH` (default: the system temp folder). The GHR1
comparisons and T3 need a Node install with meshoptimizer: this checkout's, or another named by
`SURVEYED_ROOMS_NODE_ROOT`. Without one they are skipped and say so. The `--static` proofs and
the manifest checks need the twin's manifest (`SURVEYED_ROOMS_MANIFEST`) and are skipped
without it.

T3 builds a 12-segment analytic room through the driver, from the corners to the record (its walls
by the best-view method at 100 px/m, its detail tiles 256 texels of 4 mm), checks the results
against the scene's own geometry and albedo, and ends with `--resume` on the finished tree. Every
run builds its own room, and one test holds that no sub-command on record is older than the run:
a tree left in the scratch folder was built by the tools as they stood then, and the suite once
judged a two-day-old build that way. `SURVEYED_ROOMS_TEST_KEEP=1` keeps a finished tree, for
working on one assertion without the two minutes' build each time; the `--resume` check is then
skipped, and a result from a kept tree is not one to report. The room is at quarter turn 1. It has two glass planes and a
transom, a box standing in front of the glass, an open door, a mirror patch and a cross-wall
copy patch, one coffer off centre in x and z, and a lamp painted only in the panoramas.

T4 builds a small room for each gate that neither the Grand Hall nor T3 opens:
- a plane change placed 8 cm off in either direction (no hole in the mask, and the disagreement
  is reported);
- the frosted-lower and sheer classes;
- a clear window with a segmental head (B11);
- stale masks and the glass digest;
- a chamfered wall through the corners step, then labelled and coloured (B4);
- walls whose tiles are narrower than their rounded length, through the corners, the relief, the
  atlas, the labels, the photographs and the detail (B23);
- two texels rendered off their own centres: refused by the labels without the allowance, left out
  by the corners step with it (the wall is then labelled and coloured), and refused again when
  there are more than allowed or the whole grid is in the wrong place (B24);
- a box 0.3 m proud of a plain wall, which the mesh draws 6 cm smaller on every side than the
  panoramas show it (a rim one block wide on the test's 1 cm grid, as the Saloon's is on its 5 mm
  grid): without the margin the box's dark edge is printed in the plain wall a third of a metre
  above it (1,280 texels); with `occluderMargin` (80 mm) the plain wall is clean, no texel loses
  its colour (2,182 keep a doubtful view, each one a texel no station sees clear, and each the first station of its block's sequence that
  saw it, where the view farthest from the box would be another station's on 376 of them: the
  committed `doubtful_rules.py`, run on the room), and the labels'
  files hold the views seen, the views clear and the doubtful ones given; the key is refused on
  any surface but the walls (B25);
- a pier 0.2 m proud over the wall's whole height, which the mesh draws 3 cm narrow, with eight
  stations, two more than a block ranks: six a little over a metre in front of the pier, which
  lead the ranking of the blocks at its flanks, and two 3.4 m off, which alone see the wall beside
  it clear. Without the margin the pier is printed on 1,800 texels of plain wall beside itself;
  with it (30 mm) the 1,208 texels that only a station outside their block's ranking sees clear
  take that station's view, none of the 672 doubtful views is of a texel any station sees clear,
  no plain texel takes a view that shows the pier, and the photographs colour every labelled texel
  (B25; labels that ask only the ranked stations leave the pier on 1,200 of them);
- a wall no station sees: the labels step and the photographs stop at it by name, and a wall that
  is seen is labelled and coloured as ever;
- a wall seen only through a gap of 8 cm in a screen 0.3 m in front of it: without a margin its
  strip is labelled (40 blocks); with a margin of 80 mm every view of it is within the margin of
  the screen's edge, no block is labelled, and the stop at that wall says that the margin is set
  and that 2,464 texels were seen only in views it does not count (B25);
- a board standing half a metre before a banded wall with a dado, between a station that faces it
  and two that see past it: without the edit the wall wears the board's picture and a lump; with a
  `behind` edit every row goes back to its own depth (the dado's or the face's), the bands behind
  the board are photographed from the two side stations alone, and the wall beside it is as it
  was (B26). And the corners step alone, on walls whose positions are written directly (seconds,
  with no depth maps and no labels): only what stands more than 6 cm before its row's depth moves,
  and a moulding 4 cm before it stays; each row takes the depth of the 10 cm strip on the named
  side, or the one depth given, before the face; no other wall moves; of two edits on one wall
  each reads the wall as scanned; beside an open door, beside a window and beside a leaf's own
  doorway the rows whose strip lies in the opening take a depth from the nearest rows that have
  one, down to the floor; and an edit that can move nothing stops the build and says why. The
  checker holds the edit to one of `like` and `depth`, its strip to the wall, its depth to where
  the wall can be drawn, its rectangle to a texel at least, and its wall to one the corners step
  visits (B26);
- a floor patch through the floor step, on a floor where the feather is one texel: its rectangle is
  the flattened floor a stated way off and no other texel changes, with no `refill.shift` and,
  with one, after the refills (its source then holds a refilled disc); its ledger row; the
  checker takes the config; and of two patches that overlap, listed in either order, the later
  lies over the earlier, with the ledger's rows in the config's order (B29);
- the floor refills' roll along z and along x (B19);
- a table before a wall, in a made-up scan with a floor under it and the wall's own face behind
  it, through the things step as the build runs it: cut clear of both, mirrored about a plane
  between its grid lines, a hole and its twin closed, its three pages in one picture, its bounds
  in the planner frame; the same bytes on a second run; a thing whose box holds none of the mesh
  refused by name with nothing written; and the report against the files, with each way a publish
  finds them apart (B28);
- the ceiling relief's fallback height, padding and spacing.

## Starting a room

1. Measure the outline, openings, ceiling and fittings from the mesh in E57; choose `centre`,
   `floorZ` and `quarterTurns` so the windows' wall is on −z where there is one.
2. Write `<slug>.room.json` and run `check_room.py` with the manifest until it passes.
3. Run `build-room.py ... --plan` and read the ledger; then build into a work directory.
