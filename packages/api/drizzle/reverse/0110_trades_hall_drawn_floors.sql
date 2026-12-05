-- REVERSE of migration 0110_trades_hall_drawn_floors (T-773's data release).
-- Never journaled and never run by the migrator: an operator runs it, in one
-- transaction, with src/scripts/reverse-data-migration.ts: a dry run first,
-- then --apply. Against production, --apply runs only with Blake's explicit
-- yes, given for that run; the dry run needs none, though it is a write that
-- is rolled back and briefly locks the three rows. docs/engineering/
-- room-floors.md has the procedure and the commands.
--
-- It puts the Saloon, the Reception Room and the Robert Adam Room back to the
-- seed rectangles 0110 replaced, with the sizes they had (12.00 x 7.00,
-- 13.40 x 11.20, 9.70 x 5.60), height untouched: the mirror of 0110, with the
-- same literals (a test pins both files to the same frozen copy).
--
-- Order. Reverse this data first, before any rollback of T-773's code:
--   - never revert T-773's first release (the API rule that judges only a new
--     or moved piece) once any layout has been saved while this data was live:
--     this reverse moves no piece, so a piece saved on the drawn floor beyond
--     the seed rectangle stays there, and without that rule its layout would
--     stop saving whole;
--   - never roll the API's image back past 0110 while this data is live: the
--     readers 0110's release carries (public discovery's kept sizes, the sheet
--     zones' frame) would be gone, and an image whose journal lacks 0110 is
--     refused by every deploy once the ledger holds it.
-- Then (room-floors.md, Rolling R2 back): merge a revert that drops only
-- 0110's file and journal entry, which the deploy gates refuse while the ledger
-- holds 0110; remove 0110's ledger row, on Blake's explicit yes; redeploy the
-- revert. Master must never carry 0110 while the ledger lacks its row: any
-- deploy of a master that carries 0110 runs it again, including the Deploy
-- workflow on a docs-only push. The withheld Reception Room size stays in any
-- revert.
--
-- Guarded as 0110 is. A row is found by its venue's slug and its own slug. A
-- row at the drawn floor and its bounds is put back; a row already at the seed
-- rectangle and its size is left as it is, so running it twice is inert; a
-- database without the row is left alone. A row in any other shape stops the
-- run and names the row, and nothing is written.
--
-- It leaves 0110's row in drizzle.__drizzle_migrations, deliberately: the
-- migrator compares the journal with that ledger, so a deploy that still
-- carries 0110 does not run it again and undo this reversal. The row is removed
-- only after master stops carrying 0110, as above. To store the drawn floors
-- again later, ship a new guarded migration from the record, numbered and
-- timed after every ledger row; never put 0110 back.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $reverse_floors$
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
      IF stored.floor_plan_outline = room.seed_outline
        AND stored.width_m = room.seed_width_m AND stored.length_m = room.seed_length_m
      THEN
        RAISE NOTICE 'TRADES_HALL_FLOOR_ALREADY_SEED: space % (%) is already the seed rectangle; left as it is', stored.id, stored.slug;
        CONTINUE;
      END IF;
      IF stored.floor_plan_outline IS DISTINCT FROM room.floor_outline
        OR stored.width_m IS DISTINCT FROM floor_width
        OR stored.length_m IS DISTINCT FROM floor_length
      THEN
        RAISE EXCEPTION 'TRADES_HALL_FLOOR_CONFLICT: space % (%) is % x % m with outline %, neither the drawn floor nor the seed rectangle',
          stored.id, stored.slug, stored.width_m, stored.length_m, stored.floor_plan_outline
          USING ERRCODE = '23514',
            HINT = 'Reconcile the room with packages/types/src/trades-hall-room-floors.ts before reversing.';
      END IF;
      UPDATE spaces
        SET floor_plan_outline = room.seed_outline, width_m = room.seed_width_m, length_m = room.seed_length_m, updated_at = now()
        WHERE id = stored.id;
      RAISE NOTICE 'TRADES_HALL_FLOOR_REVERSED: space % (%) is back to the seed rectangle, % x % m', stored.id, stored.slug, room.seed_width_m, room.seed_length_m;
    END LOOP;
  END LOOP;
END
$reverse_floors$;
