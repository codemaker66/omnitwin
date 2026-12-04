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
- migration `0110_trades_hall_drawn_floors`, whose literals a test parses and
  pins to the records (`trades-hall-floors-migration-postgres.test.ts`).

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
pinned by the forward migration's test to the same literals. An operator runs it
in one transaction with `src/scripts/reverse-data-migration.ts`, in the API's
container with the service's own `DATABASE_URL`:

```
node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <database host>
node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <database host> --apply
```

The first is a dry run: the reverse runs and is rolled back, and its notices say
what it would do to each row. `--host` must name `DATABASE_URL`'s host. It runs
only where the forward migration is recorded in the ledger, and it leaves that
ledger row in place, so a deploy that still carries the forward file does not
run it again. To store the forward data again, ship a new migration.

## T-773's releases and their rollback order

1. **R1, the API's rule** (judge on change). Changes no data.
2. **R2, the data**: the registry, the seed, migration 0110 and its reverse, the
   readers that assumed a centred room, and public discovery's sizes. Merges only
   after R1 is live and the public rooms read gives the seed rectangles
   (Saloon 12 x 7, Reception Room 13.4 x 11.2, Robert Adam Room 9.7 x 5.6, centred).
   After its deploy, the same read must give each room its record's outline,
   with width and length its bounds.
3. **R3, the planner reads the row**, after R2's outlines read back.

Roll back in the opposite order. **Reverse R2's data first, by its reverse,
before ever reverting R1.** With the drawn floors stored and R1 gone, every
piece of a layout is judged again, so a layout holding a piece the old rectangle
admitted and the drawn floor does not stops saving whole. Reverting R2's code
alone, data kept, is consistent: the planner draws the same floors the rows hold.

## Sizes

Width and length follow the outline (the invariant above), so after R2 the
shaped rooms' rows say 13.10 x 6.90, 9.60 x 12.00 and 11.40 x 12.70 m. Staff
surfaces that state a room's size from its row follow: the hallkeeper sheet and
its PDF, the admin panel, Event Architect's brief. So do the public read of a
venue's spaces and the room size a new proposal version's drawing states for
screen readers, which Blake chose on 25 November 2026 to leave reading the row.
Public discovery (`get_venue`) does not follow: Blake chose to keep today's
figures (4 December 2026, T-793), so it states the figures it stated before R2,
from `PUBLISHED_ROOM_SIZES` in `services/public-discovery.ts`, the one place a
later change of that decision is made.

The proposal composer's staff estimate takes a room's area from its outline
(`roomFloorAreaM2`), not width times length, which over-states an L.
