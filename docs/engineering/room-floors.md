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

- the planner's drawn walls (`packages/web/src/data/room-geometries.ts`, one
  array per room, so `PIER_RUNS` in `lib/room-floor.ts` still attaches by
  identity);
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
only where the forward migration is recorded in the ledger, and it leaves that
ledger row in place, so a deploy that still carries the forward file does not
run it again. To store the forward data again, ship a new guarded migration;
never delete a migration's ledger row to make the migrator run it again.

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
   Reception Room size in a new proposal. Merges after R1 is live and census A
   (both done, 4 December 2026). After its deploy, census C: the public rooms
   read gives each room 0110's outline exactly, with width and length its
   bounds.
3. **R3, the planner reads the row**, after census C.

## Rolling R2 back

**Never revert R1 while R2's data is live, and never roll the API's image back
past R2 while its data is live. Revert R2's data first, by its reverse guarded
migration.**

- With the drawn floors stored and R1 gone, every piece of a layout is judged
  again, so a layout holding a piece the old rectangle admitted and the drawn
  floor does not stops saving whole.
- R2's code carries readers its data depends on: public discovery's kept sizes
  (`PUBLISHED_ROOM_SIZES`) and the sheet zones' frame (`roomFrameOf`). Code
  without them over R2's data would tell AI assistants the drawn floors' sizes,
  against Blake's choice (T-793), and put the Robert Adam Room's sheet zones
  2.65 m off its frame.
- Once production's ledger holds 0110, an image whose journal lacks it is
  refused on every API deploy: the migration tail gate refuses a ledger longer
  than the journal, and the pre-deploy migrator refuses a ledger that does not
  match the journal's count (`verify-migration-tail-readiness.ts`,
  `migrate-before-deploy.ts`).

The procedure, in order:

1. **Reverse R2's data** with the runner: the dry run, then `--apply` with
   Blake's explicit yes. Do this while R2's image is still serving, since only
   it carries the reverse file and the runner.
2. **Roll forward** a revert of R2 that **keeps** 0110's file, its journal
   entry, the reverse file and the runner, reverting only what should go (the
   readers, the registry's use). Reverting the readers is safe only after step 1.
3. **If an image rollback is unavoidable** (a redeploy of an image from before
   R2), first do step 1, then remove 0110's row from `drizzle.__drizzle_migrations`
   so the older journal matches the ledger again. That is a production write,
   run only with Blake's explicit yes. Deploying R2 again later runs 0110
   again through the migrator, guarded as before.

Splitting a release like this one into readers first and data second is a sound
alternative: rolling the data release back then keeps the readers.

## Sizes

Width and length follow the outline (the invariant above), so after R2 the
shaped rooms' rows say 13.10 x 6.90, 9.60 x 12.00 and 11.40 x 12.70 m. Staff
surfaces that state a room's size from its row follow: the hallkeeper sheet and
its PDF, the admin panel, Event Architect's brief.

Blake's choice of 25 November 2026 left three public places reading the row
until T-662 replaced it. Since R2 changes the row first, he decided again. For
the two readers below: On 5 December 2026 Blake answered twice, Both follow the drawn floor at 10:41 UTC and App follows floor, no size at 10:57 UTC, then confirmed App follows floor, no size.

- **Public discovery (`get_venue`)** keeps today's figures (4 December 2026,
  T-793). It states the sizes and areas it stated before R2, from
  `PUBLISHED_ROOM_SIZES` in `services/public-discovery.ts`, the one place a
  later change is made, and its note says the figures are the venue's room
  records rather than computed from the floor plan.
- **The app's room data**, the public read of a venue's spaces, follows the
  drawn floor (5 December 2026), as R2 does.
- **A new proposal version** gives no size for the Reception Room (5 December
  2026, under his rule of 24 November: no Reception Room size until the venue
  confirms one). The version's drawing keeps its scale; its screen-reader line
  (`ProposalLayoutVisual`) drops the size clause, marked at save time by the
  snapshot's `roomSizeWithheld`, and a version made from the planner's Share
  lens carries no room size line. Keyed by the venue's database slug and the
  room's slug (`isTradesHallRoomSizeWithheld`, from
  `TRADES_HALL_WITHHELD_ROOM_DIMENSIONS`). Other rooms state their drawn floor's
  size, and versions already made keep what they say.

The proposal composer's staff estimate takes a room's area from its outline
(`roomFloorAreaM2`), not width times length, which over-states an L. The
planner's own estimate (the spatial HUD and the Guests lens) still uses its
floor's bounds, so the two can differ for a shaped room.

## Known limits

- **Sheet zones in a room of two sections.** The zones are bands of the floor's
  bounds. In the Robert Adam Room the north band is a third of the upper
  section, and the upper section's middle reads as "Perimeter". A frame per
  section is a follow-up.
- **Event Architect's assumed entrance and exit.** Its guest-flow replay puts
  them at the outline's horizontal extremes on the vertices' average depth,
  which in the Robert Adam Room's floor (average y 6.15) lies outside the
  walls; the replay snaps them to the nearest walkable cell, so its walking
  figures there are approximate. Choosing points inside the floor is a
  follow-up.
