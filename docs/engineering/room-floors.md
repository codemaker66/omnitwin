# Room floors: one outline for the planner and the save check

T-773. A room's floor is its stored row, `spaces.floor_plan_outline`: an array
of `{x, y}` metres, room-centred, with `y` the planner's z (a placed piece's
`positionZ`). `width_m` and `length_m` are that outline's bounds, rounded to
`numeric(6,2)` (the invariant in `db/schema.ts`, established by migration 0007
and kept by every write in `routes/spaces.ts`). Every reader takes the room from
that row: the API's save check, the hallkeeper sheet and its PDF, the visitor
plan, proposal drawings, saved-layout evidence and Event Architect. From T-773's
third release the planner does too.

## Trades Hall's shaped rooms

The Saloon, the Reception Room and the Robert Adam Room are not the rectangles
of their published sizes. Each one's floor has one source text,
`packages/types/src/trades-hall-room-floors.ts`: the outline, the planner's pier
runs (which travel with the outline, because they name its runs by index),
where the outline came from, and the stored shapes it may replace
(`supersedes`). Everything else takes it from there:

- the planner's pier runs (`pierRunsFor` in `packages/web/src/lib/room-floor.ts`),
  which apply to a room only while its stored outline is its record's, point for
  point (below); the planner draws the walls themselves from the stored row;
- the named entries in `packages/web/src/data/room-geometries.ts`, which keep
  each room's presentation for the planner and its polygon for the pages that
  show Trades Hall's own rooms;
- `TRADES_HALL_ROOMS`, which lives beside the records (moved from `space.ts`, so the enquiry forms' bundles, which carry `space.ts`, do not carry the floors), and the API's seed;
- migration `0110_trades_hall_drawn_floors`, written from the records; a test
  pins its literals to a frozen copy and checks the records still hold or
  supersede that floor (`trades-hall-floors-migration-postgres.test.ts`).

The Robert Adam Room's origin is the middle of its upper section, so its floor
runs from y = -3.7 to y = +9.0: not centred. A reader must take a room's frame
from its outline's bounds, never assume the rectangle of its width and length
centred on the origin (`roomFrameOf` in `services/spatial-classifier-v2.ts`).

The records are hand-drawn, not surveyed. When T-662's surveyed outlines replace
them, the change is made in the record (the hand-drawn outline moving into
`supersedes`) and reaches the rows through a new guarded migration.

Rows are keyed by the venue's database slug, `trades-hall-glasgow`
(`TRADES_HALL_DATABASE_VENUE_SLUG`), and the room's slug: both unique and
unchangeable. Never by a room's name (it can be renamed) or id (different in
every environment). The asset and twin namespace's slug is `trades-hall`, also
exported as a `TRADES_HALL_VENUE_SLUG`; tests pin the two apart.

## The save check

`packages/types/src/placement-containment.ts` (T-773's first release): a piece's
centre must stand on its room's stored floor, to 1 mm. Only a piece that is new,
or that a write would store at another millimetre than where it stands, is
judged, so a layout that saved keeps saving through any change of outline. Walls
only: the planner's 0.6 m band and 15 cm pier clearance say where Lay out puts
things, not what the room admits.

## Changing a stored outline: the guarded migration

On 0106's pattern. Each row is rewritten only from the exact shape (outline,
width and length) its record supersedes; a row already at the new floor is left
as it is, so replaying is inert; a database without the row is left alone; a
row in any other shape stops the migration with `23514` and its id, slug, size
and outline, and nothing is written. Stopping rather than skipping is
deliberate: a skipped row would be recorded as migrated and never retried, while
a stop keeps the migration pending, fails the deploy and leaves the previous
container serving until the row is reconciled. Rows are locked
`FOR NO KEY UPDATE`, in slug order, under `lock_timeout = '5s'`, so a layout save
(whose foreign key takes `FOR KEY SHARE`) is never held up.

## Reversing a data migration

The migrations are forward-only. A migration that rewrites rows may carry a
reverse beside it, `packages/api/drizzle/reverse/<tag>.sql`: never journaled,
never run by the migrator, guarded the same way in the other direction, and
pinned by the forward migration's test to the same frozen literals. An operator
runs it in one transaction with `src/scripts/reverse-data-migration.ts`, in the
API's container with the service's own `DATABASE_URL`:

```
node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <database host>
node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <database host> --apply
```

**Against production, `--apply` runs only with Blake's explicit yes, given for
that run; the dry run needs none.** The dry run is still a write that is rolled
back, not a read: it takes the rows it would change (`FOR NO KEY UPDATE`, at
most 5 s to take them), runs the reverse, and rolls back, and its notices say
what it would do to each row. `--host` must name the host `DATABASE_URL`
connects to, and a URL that names another host in its query is refused. It runs
only where the forward migration is in its build's journal and recorded in the
ledger, and it leaves that ledger row in place, for good: every deployment that
carries the forward file then finds nothing pending, so no redeploy or re-run
applies it again (Rolling R2 back, below). To store the forward data again,
ship a new guarded migration; never delete a migration's ledger row.

An applied migration is never edited: its hash is in the ledger and the deploy
gate refuses a changed one. Its test pins it to a frozen copy of its own
literals, and when the record changes (T-662's survey), the test still checks
that the record holds the floor 0110 wrote or names it among the shapes it
supersedes.

## T-773's releases

1. **R1, the API's rule** (judge on change). Changes no data. Merged as
   2c7eb8b6 and live (4 December 2026).
2. **R2, the data**: the registry, the seed, migration 0110 and its reverse, the
   readers that assumed a centred room, public discovery's kept sizes, and no
   Reception Room size in a new proposal. Merged as dc151e8a and live (6
   December 2026). Census C passed at 2026-12-06T15:26:29Z: the public rooms
   read gives each room 0110's outline exactly, with width and length its
   bounds.
3. **R3, the planner reads the row** (below), after census C.

## The planner reads the row (R3)

The planner draws every room from its stored outline (`resolveRoomGeometry` in
`packages/web/src/data/room-geometries.ts`), so it places, snaps and bounds
furniture on the floor the API judges, and an admin's edit of an outline or a
new venue's room draws as stored. Every room's walls are its row's, with one
exception, the Grand Hall's, stated exactly below:

- **Named presentation.** A named Trades Hall room keeps its ceiling height and
  features from its entry, and only while the venue read
  (`useTradesHallVenue`) is not false. Another venue's "Saloon" is its own row
  and its own height. The Grand Hall's entry is the recorded hall's alone
  (below).
- **The Grand Hall: one predicate** (the release lead's ruling A on #544,
  8 December 2026). `isRecordedGrandHall(space, venue)` in
  `room-geometries.ts` holds for a space named "Grand Hall" whose venue read is
  not false and whose stored outline is the recorded hall: the Grand Hall's
  outline in `TRADES_HALL_ROOMS` (`@omnitwin/types`), the one migration 0106
  wrote, point for point (to 1e-9) and in the same order (`isRecordedOutline`,
  the comparison the pier runs use). It alone decides everything the planner
  keeps for the hall:
  - the scan's walls (21.135 by 10.59 m, centred) under the 6.7 m coffered
    ceiling and the dome (`resolveRoomGeometry`). The recorded row is the
    measured hall rounded up to the centimetre so that it contains those walls
    (`packages/api/src/db/grand-hall-e57.ts`): the planner draws the hall where
    the scan measured it, 2.5 mm inside the row at each end, and the API judges
    the row;
  - the modelled hall (`GrandHallModel`) with its light, views, moods, walk,
    stage, Assembly, Present and captions: `isModelledGrandHall` and
    `useModelledGrandHall` (`components/grand-hall/hall-identity.ts` and
    `hall-space.ts`), which read the planner space's name and stored outline;
  - the hall's photographs and relief fetched as the planner's route matches
    (`lib/planner-route-start.ts`), which asks the same test of the row it has
    just read, before the editor loads;
  - its capture, floor skin and capture arrival (`plannerCaptureRoom` in
    `hooks/use-room-runtime-splat.ts`), which the scene, the layer controls and
    the outliner read;
  - its surveyed doors, the exits Lay out serves and its walls' names: the room
    hook sets the door store's `recordedRoom` by the predicate, and Lay out, the
    gangway review and its record read it, never the space's slug.

  **The consequence: editing the Grand Hall's outline away from the recorded
  row makes the planner draw that row as a plain room, with no model, because
  the model is the recorded hall.** So does a second space named "Grand Hall"
  and another venue's hall, its read still out included: each is its own walls
  at its own height (`RoomMesh`), with no dome, model, hall views, walk, hall
  captions, capture or recorded doors, and the planner judges every piece on
  that row, the floor it shows. The one thing still keyed on the name is the
  procedural shell's styling (parquet and the hall's ornaments), T-815.
  Production's one Grand Hall holds the recorded row, so nothing changes live.
  The arrival curtain's picture is not part of this: it is the room's arrival
  image, chosen by the room's slug and the venue, and claims nothing of a floor.
- **Pier runs** (`pierRunsFor` in `lib/room-floor.ts`) come from the room's
  record, by its slug, only while its stored outline equals the record's point
  for point (to 1e-9, in the record's order) and the venue read is not false
  (Trades Hall, or still unread). An edited outline, or another venue's room of
  the same slug, has none, and every run keeps the band beyond its corners'
  stretch.
- **One floor per room.** The converted walls are kept by the space's id, its
  name, its stored height, whether its named presentation applies and its
  outline's exact text, and the floor built from them by those walls and their
  pier runs. So a room read again hands the room store the same floor object
  and nothing downstream recomputes, while it is among the last 32 rooms read:
  each read makes a room the newest, and the least recently read is dropped.

The blueprint plan frames the same walls (`lib/blueprint/adapt.ts`). Every
reader passes the venue read, which `resolveRoomGeometry` and the blueprint's
`AdaptInput` require, so the compiler names a caller that has none: the room
hook, `PlannerScene` and the blueprint page pass `useTradesHallVenue`'s answer,
and the planner lab passes true for its made-up Trades Hall venue. While the
read is still out (null) a room is taken to be Trades Hall's, the same
optimistic rule as the modelled Grand Hall.

Two follow-ups from R3's first review, T-814 and T-815, are under Known limits
below.

## Rolling R2 back

**Never revert R1 once any layout has been saved while R2's data was live, and
never roll the API's image back past R2. To undo R2, reverse its data by its
reverse guarded migration, and roll forward. 0110's ledger row is never
removed.**

The procedure:

1. **Reverse R2's data** with the runner, in the serving image (any image built
   since R2 merged: it carries 0110 in its journal, which the runner needs, and
   the reverse file): the dry run, then `--apply` with Blake's explicit yes.
   The ask carries a count of saved pieces outside the seed rectangles (below),
   a read-only census of production run only with his approval. When the
   reverse is applied, the session log records it, and that the ledger keeps
   0110's row while the data is reversed.
2. **If R2's readers must go too, roll forward a revert that keeps 0110's file
   and journal entry**, its reverse file and the runner, and the withheld
   Reception Room size. Reverting the readers is safe only after step 1.

What follows from keeping the row:

- **Redeploys and re-runs are harmless.** Every deployment whose journal carries
  0110 finds nothing pending, so a Railway redeploy of one, or a CI or Deploy
  re-run for a commit that carries 0110, applies nothing: the tail gate passes
  with nothing pending, and drizzle runs only entries whose `when` is later
  than the ledger's newest `created_at`, which 0110's row is or precedes.
  Removing the row would undo that: any deployment or Deploy run carrying 0110
  would then apply it again with no one's yes.
- **An image rollback past R2 is not available; roll forward.** An image whose
  journal lacks 0110 (one built before R2 merged) is refused by the tail gate,
  as after any applied migration: the ledger is longer than its journal. The
  gate runs in Railway's pre-deploy and in the Deploy workflow. Whether
  Railway's Rollback reruns the pre-deploy is not recorded here, so it is never
  used to go past R2.
- **Bringing the drawn floors back later is a new migration**, guarded from the
  seed rectangles the reverse restored, numbered and timed after every ledger
  row. It is never a re-run of 0110, which the ledger already holds.
- **With later migrations.** Once others follow 0110 in the ledger, every image
  that lacks one of them is refused, an image carrying 0110 among them included,
  and the procedure is the same: the runner still finds 0110 in any later
  image's journal and in the ledger.
- **The reverse holds only while the three rows hold 0110's exact output.** If
  a later migration (T-662's surveyed floors, for one) or an admin has changed a
  row, its guard stops with `TRADES_HALL_FLOOR_CONFLICT`, names the row and
  writes nothing. A person then decides: that later change's own reverse first,
  or reconciling the row, before this reverse runs.

Why the order and the rule:

- **R1 and the layouts saved under R2.** While R2's data is live, a layout can
  save a piece anywhere on the drawn floor outside the seed rectangle: for
  example in the Robert Adam Room's lower section (y 2.8 to 9.0) or its upper
  margins (|x| 4.85 to 5.7, y -3.7 to -2.8), the Saloon's alcoves (|x| 6.0 to
  6.55) or the Reception Room's ends (|y| 5.6 to 6.0). The reverse moves no
  piece. Such a piece stays where it was saved: its layout keeps saving while it
  stands there, since R1 judges only a new or moved piece; moving it to another
  point outside the rectangle is refused, as is a new piece there; and its sheet
  and visitor plan draw it beyond the stored walls. Without R1 every piece would
  be judged again, and each such layout would stop saving whole. Census B found
  no saved piece in the three rooms before R2 (4 December 2026).
- **The readers.** R2's code carries readers its data depends on: public
  discovery's kept sizes (`PUBLISHED_ROOM_SIZES`) and the sheet zones' frame
  (`roomFrameOf`). Code without them over R2's data would tell AI assistants the
  drawn floors' sizes, against Blake's choice (T-793), and put the Robert Adam
  Room's sheet zones 2.65 m off its frame. Over the reversed rows they state
  what the rows say.
- **The withheld Reception Room size stays in any revert.** It keys on the
  venue's and the room's slugs, not on R2's data: the snapshot's
  `roomSizeWithheld`, the API's `roomSizeWithheldFor` and the room line it
  stores as null, `ProposalLayoutVisual`'s reader and the Share lens's guard.

How the machinery runs migrations (each claim read in the source):

- **Railway's pre-deploy migrates every API build it deploys.** A push to a
  watched path (`.railway/watch-patterns.json`) builds the image; before traffic
  moves, Railway runs `migrate-before-deploy.js` (`.railway/railway.ts`,
  `preDeploy`), which runs the tail gate and then drizzle's migrator, and
  refuses the deployment if the ledger does not then match the journal.
- **The Deploy workflow is the audited second pass.** It runs after each
  successful master CI, for that run's commit if master contains it, and waits
  for the Production environment's required reviewer before its job runs the
  tail gate and `drizzle-kit migrate` (`.github/workflows/deploy.yml`). CI runs
  on every push to master, with no path filter.

Splitting a release like this one into readers first and data second is a sound
alternative: rolling the data release back then keeps the readers.

## Sizes

Width and length follow the outline (the invariant above), so after R2 the
shaped rooms' rows say 13.10 x 6.90, 9.60 x 12.00 and 11.40 x 12.70 m. Staff
surfaces that state a room's size from its row follow: the hallkeeper sheet and
its PDF, the admin panel, Event Architect's brief.

Blake's choice of 25 November 2026 left three public places reading the row
until T-662 replaced it. Since R2 changes the row first, he decided again. For
the two readers below, on 5 December 2026 Blake answered twice, that both follow
the drawn floor (10:41 UTC) and that the app follows the floor with no size
(10:57 UTC), then confirmed that the app follows the floor with no size.

- **Public discovery (`get_venue`)** keeps today's figures (4 December 2026,
  T-793). It states the sizes and areas it stated before R2, from
  `PUBLISHED_ROOM_SIZES` in `services/public-discovery.ts`, the one place a
  later change is made. Its note says the figures are the venue's room records
  in Venviewer and, for a few rooms, the figures those records gave before the
  room was redrawn; it never says they are computed from the floor plan.
- **The app's room data**, the public read of a venue's spaces, follows the
  drawn floor (5 December 2026), as R2 does.
- **A new proposal version** gives no size for the Reception Room (5 December
  2026, under his rule of 24 November: no Reception Room size until the venue
  confirms one). The API decides, keyed by the venue's database slug and the
  room's slug (`roomSizeWithheldFor`, with `isTradesHallRoomSizeWithheld` from
  `TRADES_HALL_WITHHELD_ROOM_DIMENSIONS`), never by name: it marks the version's
  drawing `roomSizeWithheld`, so its screen-reader line
  (`ProposalLayoutVisual`) drops the size clause, and it stores no room line,
  whatever room line was sent. The planner's Share lens previews the same: it
  keys on the venue's database slug alone (`TRADES_HALL_DATABASE_VENUE_SLUG`)
  and withholds the line until the venue read names another venue. The
  drawing keeps its scale, so its bounds (9.60 by 12.00 m) stay in the version's
  data and in what the share link returns, though no surface states them. Other
  rooms state their drawn floor: the Share lens's line gives a shaped room's
  drawn floor area (the Robert Adam Room 110 m², not its bounds' 145 m²).
  Versions already made keep what they say.

The proposal composer's staff estimate takes a room's area from its outline
(`roomFloorAreaM2`), not width times length, which over-states an L. The
planner's own estimate (the spatial HUD and the Guests lens) still uses its
floor's bounds, so the two can differ for a shaped room.

## Known limits

- **Sheet zones in a room of two sections** (T-800). The zones are bands of the
  floor's bounds. In the Robert Adam Room the north band is a third of the upper
  section, and the upper section's middle reads as "Perimeter". A frame per
  section is T-800's, after R3.
- **Event Architect's assumed entrance and exit** (T-801). Its guest-flow replay
  puts them at the outline's horizontal extremes on the vertices' average depth,
  which in the Robert Adam Room's floor (average y 6.15) lies outside the walls;
  the replay snaps them to the nearest walkable cell, so its walking figures
  there are approximate. Choosing points inside the floor is T-801's, after R3.
- **Degenerate outlines** (T-814). The API accepts any outline of three or more
  points, a zero-area or self-cancelling one included. The planner finds no
  floor in an area of 0, and a centred bow-tie passes as a centred rectangle, so
  it plans such a room on the centred rectangle of its bounds while the API
  judges the row. Pre-existing for unnamed rooms; since R3 it reaches Trades
  Hall's named rooms too, whose named walls masked such a row before. Refusing
  such outlines at the API, or planning an area of 0 as no floor, is T-814's.
- **The Grand Hall's styling by name** (T-815). `PlannerScene` styles a room
  named "Grand Hall" as the hall (parquet and the hall's ornaments) by its name
  alone, another venue's and any non-recorded row included; its walls, floor
  and height are its row's. Guarding it by the hall's predicate
  (`isRecordedGrandHall`) is T-815's.
- **Other rooms' captures and surveyed models follow the slug, not the row.**
  The Saloon's, Reception Room's and Robert Adam Room's staged captures
  (`plannerCaptureRoom`) and a surveyed room's model
  (`components/surveyed-room`) are aligned to their recorded floors but are
  chosen by the space's slug and venue alone. A shaped room whose outline is
  edited away from its record would show them where the record lies while the
  planner judges the edited row. Production holds the records, captures are
  held there (`gaussianSplatsAvailable`) and surveyed rooms are asked for per
  device, so nothing differs live; ruling A covers the Grand Hall only. A
  follow-up row is owed.
