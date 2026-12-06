-- Trades Hall's three shaped rooms, stored at the floor the planner draws
-- (T-773, its data release). 0110 at journal idx 107 while it is the first
-- migration ready to merge; otherwise it renumbers once, to the next free
-- number at merge. A renumber moves together: this file's name, the journal
-- entry's tag, idx and `when` (later than every entry before it, or Drizzle
-- skips it silently), the reverse file's name, and the docs that name 0110.
--
-- The Saloon, the Reception Room and the Robert Adam Room are stored as
-- rectangles centred on the origin, 12 x 7, 13.4 x 11.2 and 9.7 x 5.6 m: the
-- seed's rectangles of their published sizes, which production's public rooms
-- read gave on 11 November 2026. The planner draws and places in each room's
-- own floor: the Saloon with four alcoves, the Reception Room as an L, the
-- Robert Adam Room with a lower section running to y = +9.0. The API judges a
-- new or moved piece against the stored outline (lib/placement-validation.ts),
-- so it refused pieces the planner placed on the real floor (the Robert Adam
-- Room's Lay out from 21 guests) and admitted some it drew outside the walls.
-- This writes each room's floor into its row, so the save check, the
-- hallkeeper sheet, the visitor plan, proposals and Event Architect all read
-- the room the planner drew.
--
-- Each floor is its record in packages/types/src/trades-hall-room-floors.ts
-- as it stands when this is written. A test parses the literals below and pins
-- them, and the reverse's, to a frozen copy of these figures, and checks that
-- the record still holds this floor or names it among the shapes it
-- supersedes: once applied, this file is never edited, and a later shape
-- reaches the rows by a new migration. width_m and length_m become the floor's
-- bounds, rounded to numeric(6,2) as 0007 rounds them (the invariant in
-- db/schema.ts): Saloon 13.10 x 6.90, Reception Room 9.60 x 12.00, Robert Adam
-- Room 11.40 x 12.70. height_m is untouched. Public discovery keeps stating the
-- sizes it stated before (services/public-discovery.ts), as Blake chose on
-- 4 December 2026 (T-793).
--
-- A row is found by its venue's slug, 'trades-hall-glasgow', and its own slug,
-- both unique and unchangeable; never by name or id, so this does the same on
-- every database. It is rewritten only from the seed rectangle and size its
-- record says it supersedes; a row already at the floor is left as it is, so
-- replaying is inert, and a database without the row (a test database, another
-- venue's) is left alone. A row in any other shape was changed by something
-- this file does not know about, so it stops and names the row rather than
-- overwrite it: the migration stays pending, the deploy fails, the previous
-- container keeps serving, and nothing is written until the row is reconciled
-- with the record. The migrator runs this file in one transaction with every
-- other pending file, so a stop on the third room leaves the first two as they
-- were.
--
-- Rows are locked FOR NO KEY UPDATE, the lock an UPDATE of non-key columns
-- takes anyway, in slug order: a layout save that references a room (its
-- foreign key takes FOR KEY SHARE) goes on while the migrator's transaction is
-- open, and a lock held elsewhere stops the deploy after 5 s rather than
-- hanging it.
--
-- To reverse: drizzle/reverse/0110_trades_hall_drawn_floors.sql, the mirror of
-- this file, run by src/scripts/reverse-data-migration.ts (--apply against
-- production only with Blake's explicit yes). That reverse is how this data is
-- undone: an image rollback past this file is not available, and any code
-- revert keeps this file and its journal entry. Never revert T-773's first
-- release once any layout has been saved while this data was live. This file's
-- ledger row stays even after the reverse, so no deployment carrying this file
-- runs it again. The procedure is in docs/engineering/room-floors.md.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $floors$
DECLARE
  room record;
  stored spaces%ROWTYPE;
  floor_width numeric(6,2);
  floor_length numeric(6,2);
BEGIN
  FOR room IN
    SELECT * FROM (VALUES
      ('reception-room', 13.40, 11.20,
        '[{"x": -6.7, "y": -5.6}, {"x": 6.7, "y": -5.6}, {"x": 6.7, "y": 5.6}, {"x": -6.7, "y": 5.6}]'::jsonb,
        '[{"x": -4.8, "y": -6}, {"x": 4.8, "y": -6}, {"x": 4.8, "y": 1}, {"x": 3.65, "y": 1}, {"x": 3.65, "y": 6}, {"x": -3.65, "y": 6}, {"x": -3.65, "y": 1}, {"x": -4.8, "y": 1}]'::jsonb),
      ('robert-adam-room', 9.70, 5.60,
        '[{"x": -4.85, "y": -2.8}, {"x": 4.85, "y": -2.8}, {"x": 4.85, "y": 2.8}, {"x": -4.85, "y": 2.8}]'::jsonb,
        '[{"x": -5.7, "y": -3.7}, {"x": 5.7, "y": -3.7}, {"x": 5.7, "y": 3.7}, {"x": -0.1, "y": 3.7}, {"x": -0.1, "y": 8.7}, {"x": -1.6, "y": 8.7}, {"x": -1.6, "y": 9}, {"x": -2.4, "y": 9}, {"x": -2.4, "y": 8.7}, {"x": -3.3, "y": 8.7}, {"x": -3.3, "y": 9}, {"x": -4.1, "y": 9}, {"x": -4.1, "y": 8.7}, {"x": -5.7, "y": 8.7}, {"x": -5.7, "y": 8.2}, {"x": -4.9, "y": 7.5}, {"x": -4.6, "y": 6.7}, {"x": -4.5, "y": 6.2}, {"x": -4.6, "y": 5.7}, {"x": -4.9, "y": 4.9}, {"x": -5.7, "y": 4.2}, {"x": -5.7, "y": 3.7}]'::jsonb),
      ('saloon', 12.00, 7.00,
        '[{"x": -6, "y": -3.5}, {"x": 6, "y": -3.5}, {"x": 6, "y": 3.5}, {"x": -6, "y": 3.5}]'::jsonb,
        '[{"x": -5.95, "y": -3.45}, {"x": 5.95, "y": -3.45}, {"x": 5.95, "y": -1.95}, {"x": 6.55, "y": -1.95}, {"x": 6.55, "y": -0.15}, {"x": 5.95, "y": -0.15}, {"x": 5.95, "y": 0.15}, {"x": 6.55, "y": 0.15}, {"x": 6.55, "y": 1.95}, {"x": 5.95, "y": 1.95}, {"x": 5.95, "y": 3.45}, {"x": -5.95, "y": 3.45}, {"x": -5.95, "y": 1.95}, {"x": -6.55, "y": 1.95}, {"x": -6.55, "y": 0.15}, {"x": -5.95, "y": 0.15}, {"x": -5.95, "y": -0.15}, {"x": -6.55, "y": -0.15}, {"x": -6.55, "y": -1.95}, {"x": -5.95, "y": -1.95}]'::jsonb)
    ) AS floors(slug, seed_width_m, seed_length_m, seed_outline, floor_outline)
    ORDER BY slug
  LOOP
    SELECT ROUND(MAX((p->>'x')::numeric) - MIN((p->>'x')::numeric), 2),
           ROUND(MAX((p->>'y')::numeric) - MIN((p->>'y')::numeric), 2)
      INTO floor_width, floor_length
      FROM jsonb_array_elements(room.floor_outline) AS p;
    FOR stored IN
      SELECT s.* FROM spaces s JOIN venues v ON v.id = s.venue_id
        WHERE v.slug = 'trades-hall-glasgow' AND s.slug = room.slug
        FOR NO KEY UPDATE OF s
    LOOP
      CONTINUE WHEN stored.floor_plan_outline = room.floor_outline
        AND stored.width_m = floor_width AND stored.length_m = floor_length;
      IF stored.floor_plan_outline IS DISTINCT FROM room.seed_outline
        OR stored.width_m IS DISTINCT FROM room.seed_width_m
        OR stored.length_m IS DISTINCT FROM room.seed_length_m
      THEN
        RAISE EXCEPTION 'TRADES_HALL_FLOOR_CONFLICT: space % (%) is % x % m with outline %, neither the seed rectangle nor the drawn floor',
          stored.id, stored.slug, stored.width_m, stored.length_m, stored.floor_plan_outline
          USING ERRCODE = '23514',
            HINT = 'Reconcile the room with packages/types/src/trades-hall-room-floors.ts before migrating.';
      END IF;
      UPDATE spaces
        SET floor_plan_outline = room.floor_outline, width_m = floor_width, length_m = floor_length, updated_at = now()
        WHERE id = stored.id;
    END LOOP;
  END LOOP;
END
$floors$;
