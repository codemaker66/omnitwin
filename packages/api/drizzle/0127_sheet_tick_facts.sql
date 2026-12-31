-- What a setup sheet's tick was pressed at, and who took one off (T-1042,
-- 25 December 2026).
-- 0127. Its `when` in the journal is strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal or earlier value is skipped.
--
-- hallkeeper_progress.quantity is the number the row stood at when it was
-- pressed. The sheet's rows are made again from the layout each time it is
-- read, so "Round table" ticked at 2 stayed ticked when the layout went to 12.
-- A tick whose number is not the row's now leaves the row open, and the sheet
-- says what was set. Ticks stored before this carry none, and so do those of an
-- API or a page from before it: NULL counts as set, whatever the row says now,
-- which is what every tick meant until this change.
--
-- hallkeeper_unticks holds the last time a row's tick was taken off, by whom
-- and when. Taking a tick off deletes its row, so nothing was left to tell a
-- tick that had waited hours on a tablet that a colleague had since corrected
-- the row. It is staff's own act on the room and names no guest; the account's
-- id is all it keeps of the person, as the tick itself does. One row for each
-- sheet row in each of the places a layout's ticks are kept (an event, or
-- none), so it never outgrows the sheet. unticked_at is the person's own moment
-- and recorded_at the server's.
--
-- Additive: one nullable column and one new table, nothing rewritten and no
-- row read. The API of the release before runs beside it: its INSERT names its
-- own columns, its ON CONFLICT the same key, and its DELETE leaves no untick,
-- so a tick that waited is then judged as it was before.
--
-- Locks, each waited for at most ten seconds and held until the migration run
-- commits: SHARE ROW EXCLUSIVE on events, configurations and users, which the
-- new table's keys take in any case, then ACCESS EXCLUSIVE on
-- hallkeeper_progress for the column. The first three are taken by name, the
-- event before the layout as every writer takes them, and the ticks last, as a
-- statement that deletes an event reaches them: so no writer and this file wait
-- on each other. Reads of the first three go on.
--
-- Every statement can be run a second time and changes nothing.
--
-- Going back is a revert of the code, released like any change, that keeps this
-- file, its journal entry, the column and the table. Never drop them: the
-- ledger would still say that they were made.

SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
LOCK TABLE events, configurations, users IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS hallkeeper_unticks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_id uuid NOT NULL REFERENCES configurations(id) ON DELETE CASCADE,
  event_id uuid REFERENCES events(id) ON DELETE CASCADE,
  row_key varchar(300) NOT NULL,
  unticked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  unticked_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  -- One for each row in each place, the layout's own eventless one included.
  CONSTRAINT hallkeeper_unticks_config_event_row_unique UNIQUE NULLS NOT DISTINCT (config_id, event_id, row_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hallkeeper_unticks_event_idx ON hallkeeper_unticks(event_id);
--> statement-breakpoint
ALTER TABLE hallkeeper_progress ADD COLUMN IF NOT EXISTS quantity integer;
--> statement-breakpoint
-- The ten-second limit was for this file alone; anything after it in the same
-- migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
