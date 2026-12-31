-- One line of an approved setup sheet, changed by the venue (T-1159, 28 December 2026).
-- 0132 at journal idx 129. It lands after 0131 (the venue's rule for a new
-- hold). A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "sheet_line_changes" holds one row for each change of one line, made after
-- the sheet was approved. It is laid over the approved sheet when that is
-- read. The plan, the approved sheet, its version and its hash are not
-- touched, here or by whoever writes a row.
--
--   venue_id, event_id    held to one house: the event is the venue's.
--   configuration_id, snapshot_id
--                         the layout, and the approved version of its sheet
--                         that the change was made on. It stays with that
--                         version: a newer one does not have it.
--   number                1, 2, 3 … for one version and one event, no gap.
--   row_key               the line, by the key its sheet gives it.
--   was_quantity, now_quantity
--                         what it said and what it says; 0 is "not needed".
--   note_changed, note    whether its note was changed too, and to what; an
--                         empty note is a note that was taken away. What the
--                         note said before is not copied here: it is the note
--                         of the change before, or the approved sheet's.
--   note_from             which note the line has after this change: 0 for the
--                         approved sheet's, else the number of the change that
--                         brought it: another line's, where this one was put
--                         back to repeating it. So a note that is changed back
--                         is known as the same one when its words are gone.
--   why                   a reason, where one was given.
--   words_removed_at      when a person's name, or the words themselves, were
--                         taken out of the note and the reason.
--   changed_by, changed_at
--                         who and when. An id without a key, as a payment's
--                         is, so that no change to an account can rewrite it.
--   press_key             the key of the press that made it, so that the same
--                         press sent twice makes one change.
--   feed_change_id        the entry in the event's own list of changes that
--                         told the floor of it. An id without a key.
--   looked_at, looked_by  when somebody saw that this change is not in another
--                         plan of the room that the event uses now, and who.
--
-- What the database holds by itself, whichever code writes:
--
--   A change is never edited, deleted or truncated. A wrong one is put right
--   by the next. Two things alone may be written on a row later: that somebody
--   looked at it, once, and that words were taken out of it. It goes only with
--   the layout, the version or the event it belongs to.
--   A change follows the one before it: the next number, and it was what the
--   line said last.
--   It changes something, and it is made on an approved version of a layout of
--   its own venue.
--
-- What it leaves to the service, which holds the event while it looks: that
-- the version is the one in force, that the event uses the layout and is going
-- ahead, that the sheet has such a line, and that whoever presses had read
-- what it said last.
--
-- Locks. One new table. Its keys take a brief lock on venues, configurations,
-- configuration_sheet_snapshots and events. A lock it cannot have in five
-- seconds fails the deploy, leaving the database as it was. The limit is reset
-- at the file's end. No row of today is read or changed.
--
-- The release before this one never looks at the table. While it runs, a sheet
-- reads as it was approved.
--
-- Going back. Once this has run, this file, its journal entry and the table
-- stay, whatever else of the release is taken back: a build whose journal lacks
-- a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts). A new change can take the code out for as
-- long as no line of a real sheet has been changed. Once one has, sheets would
-- read as they were approved, and a copy printed with a change on it would be
-- answered as current: from then on it goes forward only.
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "sheet_line_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "configuration_id" uuid NOT NULL REFERENCES "configurations"("id") ON DELETE CASCADE,
  "snapshot_id" uuid NOT NULL REFERENCES "configuration_sheet_snapshots"("id") ON DELETE CASCADE,
  "event_id" uuid NOT NULL,
  "number" integer NOT NULL,
  "row_key" varchar(300) NOT NULL,
  "was_quantity" integer NOT NULL,
  "now_quantity" integer NOT NULL,
  "note_changed" boolean NOT NULL,
  "note" text,
  "note_from" integer NOT NULL,
  "why" text,
  "words_removed_at" timestamp with time zone,
  "changed_by" uuid NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "press_key" uuid NOT NULL,
  "feed_change_id" uuid NOT NULL,
  "looked_at" timestamp with time zone,
  "looked_by" uuid,
  CONSTRAINT "sheet_line_changes_event_venue_fk"
    FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE CASCADE,
  CONSTRAINT "sheet_line_changes_number_unique" UNIQUE ("snapshot_id", "event_id", "number"),
  CONSTRAINT "sheet_line_changes_press_unique" UNIQUE ("venue_id", "press_key"),
  CONSTRAINT "sheet_line_changes_number_check" CHECK ("number" >= 1),
  CONSTRAINT "sheet_line_changes_row_check" CHECK ("row_key" <> ''),
  CONSTRAINT "sheet_line_changes_was_check" CHECK ("was_quantity" >= 0),
  CONSTRAINT "sheet_line_changes_now_check" CHECK ("now_quantity" BETWEEN 0 AND 9999),
  CONSTRAINT "sheet_line_changes_something_check" CHECK ("note_changed" OR "was_quantity" <> "now_quantity"),
  CONSTRAINT "sheet_line_changes_note_check" CHECK (
    CASE WHEN "note_changed"
      THEN num_nonnulls("note", "words_removed_at") >= 1
      ELSE "note" IS NULL
    END),
  CONSTRAINT "sheet_line_changes_note_length_check" CHECK (char_length("note") <= 4000),
  CONSTRAINT "sheet_line_changes_note_from_check" CHECK ("note_from" BETWEEN 0 AND "number"),
  CONSTRAINT "sheet_line_changes_why_check" CHECK (char_length("why") <= 300 AND "why" ~ '[^[:space:]]'),
  CONSTRAINT "sheet_line_changes_looked_check" CHECK (num_nonnulls("looked_at", "looked_by") IN (0, 2))
);
--> statement-breakpoint
-- A layout's changes for one event: what each reading of a sheet asks for.
CREATE INDEX "sheet_line_changes_layout_idx" ON "sheet_line_changes" ("configuration_id", "event_id");
--> statement-breakpoint
-- For the deletion of an event, which looks for its changes.
CREATE INDEX "sheet_line_changes_event_idx" ON "sheet_line_changes" ("event_id");
--> statement-breakpoint
CREATE FUNCTION "sheet_line_changes_follow_on"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  last_number integer;
  said_last integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "configuration_sheet_snapshots" s
    JOIN "configurations" c ON c."id" = s."configuration_id"
    WHERE s."id" = NEW."snapshot_id" AND s."configuration_id" = NEW."configuration_id"
      AND s."approved_at" IS NOT NULL AND c."venue_id" = NEW."venue_id"
  ) THEN
    RAISE EXCEPTION 'A line is changed on an approved sheet of the venue''s own layout'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sheet_line_changes_sheet_check';
  END IF;
  SELECT max("number") INTO last_number FROM "sheet_line_changes"
    WHERE "snapshot_id" = NEW."snapshot_id" AND "event_id" = NEW."event_id";
  IF NEW."number" <> coalesce(last_number, 0) + 1 THEN
    RAISE EXCEPTION 'The changes of one sheet are numbered without a gap'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sheet_line_changes_next_check';
  END IF;
  SELECT "now_quantity" INTO said_last FROM "sheet_line_changes"
    WHERE "snapshot_id" = NEW."snapshot_id" AND "event_id" = NEW."event_id" AND "row_key" = NEW."row_key"
    ORDER BY "number" DESC LIMIT 1;
  IF said_last IS NOT NULL AND said_last <> NEW."was_quantity" THEN
    RAISE EXCEPTION 'A change starts from what the line said last'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sheet_line_changes_last_check';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "sheet_line_changes_follow_on"
  BEFORE INSERT ON "sheet_line_changes"
  FOR EACH ROW EXECUTE FUNCTION "sheet_line_changes_follow_on"();
--> statement-breakpoint
CREATE FUNCTION "sheet_line_changes_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  words CONSTANT text[] := ARRAY['note', 'why', 'words_removed_at'];
  looked CONSTANT text[] := ARRAY['looked_at', 'looked_by'];
BEGIN
  -- An update that changes nothing changes nothing (a bulk removal meets rows already done).
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  -- Words are taken out, and the row says when. None are put where there were none.
  IF NEW."words_removed_at" IS NOT NULL
    AND (OLD."note" IS NOT NULL OR NEW."note" IS NULL)
    AND (OLD."why" IS NOT NULL OR NEW."why" IS NULL)
    AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN
    RETURN NEW;
  END IF;
  -- Somebody looked at it, once.
  IF OLD."looked_at" IS NULL AND NEW."looked_at" IS NOT NULL
    AND (to_jsonb(NEW) - looked) = (to_jsonb(OLD) - looked) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A change of a sheet''s line is never edited: the next one puts it right'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "sheet_line_changes_guard_update"
  BEFORE UPDATE ON "sheet_line_changes"
  FOR EACH ROW EXECUTE FUNCTION "sheet_line_changes_guard_update"();
--> statement-breakpoint
CREATE FUNCTION "sheet_line_changes_deny_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- With what it belongs to: that is gone by the time its key deletes this row.
  IF TG_OP = 'DELETE' AND NOT (
    EXISTS (SELECT 1 FROM "configurations" WHERE "id" = OLD."configuration_id")
    AND EXISTS (SELECT 1 FROM "configuration_sheet_snapshots" WHERE "id" = OLD."snapshot_id")
    AND EXISTS (SELECT 1 FROM "events" WHERE "id" = OLD."event_id")
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A change of a sheet''s line is never removed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "sheet_line_changes_no_delete"
  BEFORE DELETE ON "sheet_line_changes"
  FOR EACH ROW EXECUTE FUNCTION "sheet_line_changes_deny_removal"();
--> statement-breakpoint
CREATE TRIGGER "sheet_line_changes_no_truncate"
  BEFORE TRUNCATE ON "sheet_line_changes"
  FOR EACH STATEMENT EXECUTE FUNCTION "sheet_line_changes_deny_removal"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
