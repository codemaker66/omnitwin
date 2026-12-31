-- What the venue decided on a tight gangway of a submitted layout (T-1164, 28 December 2026).
-- 0135 at journal idx 132. A renumber changes this file's name, this line, and
-- the journal entry's tag, idx and `when`. Its `when` must be strictly later
-- than the entry before it: drizzle applies a migration only when its `when`
-- is later than the last one applied, so an equal value is skipped.
--
-- "gangway_decisions" holds one row for each decision on one place: a spot
-- under the width that the guidance names, as the planner measured it and the
-- submitted version froze it. One press can decide every place along a wall,
-- and writes a row for each. The plan, its frozen version and that version's
-- hash are not touched, here or by whoever writes a row.
--
--   venue_id, configuration_id
--                         held to one house: the layout is the venue's.
--   snapshot_id, version  the frozen version it was made on. An id without a
--                         key: the old versions of an archived layout are
--                         tidied away, and a decision that still stands in the
--                         approved one may have been made on one of those.
--   number                1, 2, 3 … in the order the layout's were made.
--   place_id              the place, by the id that the planner gives it.
--   width_m, centre_x, centre_z
--                         how wide it was and where its middle was, in metres:
--                         the same place in a later version keeps its decision
--                         while it is as wide and stands where it stood.
--   decision              approved, denied or adjustment-requested.
--   note                  why; the last two always have one.
--   words_removed_at      when a person's name, or the note itself, was taken
--                         out.
--   decided_by, decided_at
--                         who and when. An id without a key, as a payment's
--                         is, so that no change to an account can rewrite it.
--   press_key             the key of the press that made it, so that the same
--                         press sent twice decides once.
--
-- What the database holds by itself, whichever code writes:
--
--   A decision is never edited, deleted or truncated. A change of mind is the
--   next one. Its note alone may be written later, to take words out of it.
--   It goes only with its layout.
--   It is made on a version of a layout of its own venue, and before that
--   version is approved: what an approval rested on stays as it was.
--   A place that is refused, or is to be changed, says why.
--
-- What it leaves to the service, which holds the layout while it looks: that
-- the version is the newest one and is being reviewed, that it has such a
-- place, that whoever presses had read what was decided on it last, and that a
-- layout is approved only when every place is accepted.
--
-- Locks. One new table. Its keys take a brief lock on venues and
-- configurations. A lock it cannot have in five seconds fails the deploy,
-- leaving the database as it was. The limit is reset at the file's end. No row
-- of today is read or changed.
--
-- The release before this one never looks at the table. While it runs, a
-- layout is approved whatever its gangways are.
--
-- Going back. Once this has run, this file, its journal entry and the table
-- stay, whatever else of the release is taken back: a build whose journal lacks
-- a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts). A new change can take the code out at any
-- time: what was decided is then no longer shown, and nothing asks for it.
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "gangway_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "configuration_id" uuid NOT NULL REFERENCES "configurations"("id") ON DELETE CASCADE,
  "snapshot_id" uuid NOT NULL,
  "version" integer NOT NULL,
  "number" integer NOT NULL,
  "place_id" varchar(400) NOT NULL,
  "width_m" double precision NOT NULL,
  "centre_x" double precision NOT NULL,
  "centre_z" double precision NOT NULL,
  "decision" varchar(20) NOT NULL,
  "note" text,
  "words_removed_at" timestamp with time zone,
  "decided_by" uuid NOT NULL,
  "decided_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "press_key" uuid NOT NULL,
  CONSTRAINT "gangway_decisions_number_unique" UNIQUE ("configuration_id", "number"),
  CONSTRAINT "gangway_decisions_press_unique" UNIQUE ("venue_id", "press_key", "place_id"),
  CONSTRAINT "gangway_decisions_number_check" CHECK ("number" >= 1),
  CONSTRAINT "gangway_decisions_place_check" CHECK ("place_id" <> ''),
  CONSTRAINT "gangway_decisions_width_check" CHECK ("width_m" >= 0),
  CONSTRAINT "gangway_decisions_decision_check" CHECK ("decision" IN ('approved', 'denied', 'adjustment-requested')),
  CONSTRAINT "gangway_decisions_why_check" CHECK ("decision" = 'approved' OR num_nonnulls("note", "words_removed_at") >= 1),
  CONSTRAINT "gangway_decisions_note_check" CHECK (char_length("note") <= 500 AND "note" ~ '[^[:space:]]')
);
--> statement-breakpoint
CREATE FUNCTION "gangway_decisions_follow_on"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "configuration_sheet_snapshots" s
    JOIN "configurations" c ON c."id" = s."configuration_id"
    WHERE s."id" = NEW."snapshot_id" AND s."configuration_id" = NEW."configuration_id" AND s."version" = NEW."version"
      AND s."approved_at" IS NULL AND c."venue_id" = NEW."venue_id"
  ) THEN
    RAISE EXCEPTION 'A gangway is decided on a version of the venue''s own layout that is not approved yet'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gangway_decisions_version_check';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "gangway_decisions_follow_on"
  BEFORE INSERT ON "gangway_decisions"
  FOR EACH ROW EXECUTE FUNCTION "gangway_decisions_follow_on"();
--> statement-breakpoint
CREATE FUNCTION "gangway_decisions_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  words CONSTANT text[] := ARRAY['note', 'words_removed_at'];
BEGIN
  -- An update that changes nothing changes nothing (a bulk removal meets rows already done).
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  -- Words are taken out, and the row says when. None are put where there were none.
  IF NEW."words_removed_at" IS NOT NULL
    AND (OLD."note" IS NOT NULL OR NEW."note" IS NULL)
    AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A decision on a gangway is never edited: the next one takes its place'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "gangway_decisions_guard_update"
  BEFORE UPDATE ON "gangway_decisions"
  FOR EACH ROW EXECUTE FUNCTION "gangway_decisions_guard_update"();
--> statement-breakpoint
CREATE FUNCTION "gangway_decisions_deny_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- With its layout: that is gone by the time its key deletes this row.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "configurations" WHERE "id" = OLD."configuration_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A decision on a gangway is never removed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "gangway_decisions_no_delete"
  BEFORE DELETE ON "gangway_decisions"
  FOR EACH ROW EXECUTE FUNCTION "gangway_decisions_deny_removal"();
--> statement-breakpoint
CREATE TRIGGER "gangway_decisions_no_truncate"
  BEFORE TRUNCATE ON "gangway_decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "gangway_decisions_deny_removal"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
