-- Who knows an event's guest numbers (T-1160, 28 December 2026).
-- 0133 at journal idx 130. It lands after 0132 (a line of an approved sheet,
-- changed). A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "venue_numbers_told" holds one row for each venue that has named the
-- departments which have to know an event's guest numbers. No row is written
-- here, for any venue: a venue without one asks the floor alone, as today.
--
--   departments        their names in the venue's own order, at most twelve:
--                      ["Kitchen", "Bar"]. A department is a name and no
--                      account. Empty when all were taken off: the row stays,
--                      so that its counter goes on.
--   revision           counts the changes, so that a save made over a list
--                      somebody changed meanwhile is refused.
--   changed_by, changed_at
--                      who made the last change and when. An id without a key,
--                      as in "venue_hold_rules", so that no change to an
--                      account can rewrite it.
--
-- "event_numbers_told" holds one row for each time somebody of the venue said
-- that a department knows an event's numbers, and one for each time that was
-- taken back.
--
--   event_id           held to the row's own venue.
--   department         its name as it stood in the list at that moment. A name
--                      taken off the list keeps its rows here.
--   kind               told, or taken_back.
--   headcount_guaranteed, headcount_expected, headcount_set_for
--                      told: the event's three numbers as they stood on the
--                      page, together. None of them: the department was told
--                      that there is no number any more.
--   takes_back_id, takes_back_kind
--                      taken_back: which row it takes back.
--   said_by_kind, said_by
--                      who pressed: a member of staff, by the id of the
--                      account. The other kind, the holder of a supplier's
--                      pass, is written by nothing yet. An id without a key.
--   recorded_at        the clock when the row was written, not when its
--                      transaction began: two who press at one moment wait for
--                      each other.
--
-- What the database holds by itself, whichever code writes:
--
--   A row is never changed, deleted or truncated. A wrong press is taken back
--   by another row, once, held by a key to a told row of the same event and
--   department: so a taking back cannot be taken back.
--   No department is blank, or longer than 40 characters.
--
-- What it leaves to the service, which holds the event while it looks: that the
-- department is in the venue's list, that the event is not over, and that a
-- press made twice is one row.
--
-- Locks. Two new tables. Their keys take a brief lock on venues and events. A
-- lock it cannot have in five seconds fails the deploy, leaving the database as
-- it was. The limit is reset at the file's end. No row of today is read or
-- changed.
--
-- The release before this one serves on for some minutes after this has run, and
-- never looks at either table.
--
-- Going back is a later change that keeps this file and both tables, with what
-- is in them: the venue's record of who was told what. Once this has run, an API
-- image whose journal lacks it is refused before it starts
-- (docs/engineering/deploy-ordering.md), so the release before is not put back
-- and nothing here is dropped by hand.
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_numbers_told" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "departments" jsonb NOT NULL,
  "revision" integer NOT NULL,
  "changed_by" uuid NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "venue_numbers_told_list_check" CHECK (
    CASE WHEN jsonb_typeof("departments") = 'array' THEN jsonb_array_length("departments") <= 12 ELSE false END),
  CONSTRAINT "venue_numbers_told_names_check" CHECK (
    NOT jsonb_path_exists("departments", 'strict $[*] ? (@.type() != "string")', '{}', true)
    AND NOT jsonb_path_exists("departments", 'strict $[*] ? (!(@ like_regex "^\\S(.{0,38}\\S)?$"))', '{}', true)),
  CONSTRAINT "venue_numbers_told_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "event_numbers_told" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "department" varchar(40) NOT NULL,
  "kind" varchar(20) NOT NULL,
  "headcount_guaranteed" integer,
  "headcount_expected" integer,
  "headcount_set_for" integer,
  "takes_back_id" uuid,
  "takes_back_kind" varchar(20),
  "said_by_kind" varchar(20) NOT NULL,
  "said_by" uuid NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "event_numbers_told_event_venue_fk"
    FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id"),
  CONSTRAINT "event_numbers_told_target_unique" UNIQUE ("id", "event_id", "department", "kind"),
  CONSTRAINT "event_numbers_told_takes_back_fk"
    FOREIGN KEY ("takes_back_id", "event_id", "department", "takes_back_kind")
    REFERENCES "event_numbers_told" ("id", "event_id", "department", "kind"),
  CONSTRAINT "event_numbers_told_taken_back_once" UNIQUE ("takes_back_id"),
  CONSTRAINT "event_numbers_told_department_check" CHECK ("department" ~ '^\S(.*\S)?$'),
  CONSTRAINT "event_numbers_told_kind_check" CHECK ("kind" IN ('told', 'taken_back')),
  CONSTRAINT "event_numbers_told_said_by_check" CHECK ("said_by_kind" IN ('staff', 'pass')),
  CONSTRAINT "event_numbers_told_counts_check" CHECK ("headcount_guaranteed" > 0 AND "headcount_expected" > 0 AND "headcount_set_for" > 0),
  -- What was told names no other row; what takes it back says which, and no number.
  CONSTRAINT "event_numbers_told_whole_check" CHECK (
    CASE WHEN "kind" = 'told'
      THEN num_nonnulls("takes_back_id", "takes_back_kind") = 0
      ELSE num_nonnulls("headcount_guaranteed", "headcount_expected", "headcount_set_for") = 0
        AND num_nonnulls("takes_back_id", "takes_back_kind") = 2 AND "takes_back_kind" = 'told'
    END)
);
--> statement-breakpoint
-- What was said of an event's numbers, in the order it was said.
CREATE INDEX "event_numbers_told_event_idx" ON "event_numbers_told" ("event_id", "recorded_at");
--> statement-breakpoint
CREATE FUNCTION "event_numbers_told_deny_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'What was said of an event''s numbers is never changed or removed: take it back'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "event_numbers_told_no_change"
  BEFORE UPDATE OR DELETE ON "event_numbers_told"
  FOR EACH ROW EXECUTE FUNCTION "event_numbers_told_deny_change"();
--> statement-breakpoint
CREATE TRIGGER "event_numbers_told_no_truncate"
  BEFORE TRUNCATE ON "event_numbers_told"
  FOR EACH STATEMENT EXECUTE FUNCTION "event_numbers_told_deny_change"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
