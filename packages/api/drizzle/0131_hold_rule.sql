-- The venue's rule for a new hold (T-1157, 28 December 2026).
-- 0131 at journal idx 128. It lands after 0130 (who on the client's side may
-- see an event). A renumber changes this file's name, this line, and
-- the journal entry's tag, idx and `when`. Its `when` must be strictly later
-- than the entry before it: drizzle applies a migration only when its `when` is
-- later than the last one applied, so an equal value is skipped.
--
-- "venue_hold_rules" holds one row for each venue that has set a rule: how long
-- a client has to decide, and what is done before then. The Diary fills a new
-- hold's form in from it. No row is written here, for any venue: a venue
-- without one fills a hold in by hand, as it does today.
--
--   decide_days        how many days after it is placed a hold is decided by.
--   decide_time        at what time of day, on the venue's clock: '12:00'.
--   next_step          what is done next, in the venue's own words. They go on
--                      every new hold, and are about no client.
--   next_step_days_before
--                      how many days before the decision that is due.
--   friday_before      a date on a Saturday or a Sunday is the Friday before.
--                      All five empty is a rule that was turned off: the row
--                      stays, so that its counter goes on.
--   revision           counts the changes, so that a save made over a rule
--                      somebody changed meanwhile is refused.
--   changed_by, changed_at
--                      who made the last change and when. An id without a key,
--                      as in "venue_confirm_rules", so that no change to an
--                      account can rewrite it.
--
-- What the database holds by itself, whichever code writes: a rule is whole or
-- empty, never a part; from 1 to 365 days; a time that is one; words that are
-- not blank; and a next step no later than the decision, and later than the day
-- the hold is placed.
--
-- A hold keeps the dates it was placed with. Nothing here points at one, so a
-- change of the rule changes no hold.
--
-- Locks. One new table. Its key takes a brief lock on venues. A lock it cannot
-- have in five seconds fails the deploy, leaving the database as it was. The
-- limit is reset at the file's end. No row of today is read or changed.
--
-- The release before this one never looks at the table.
--
-- To reverse:
--   DROP TABLE "venue_hold_rules";
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_hold_rules" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "decide_days" integer,
  "decide_time" varchar(5),
  "next_step" varchar(200),
  "next_step_days_before" integer,
  "friday_before" boolean,
  "revision" integer NOT NULL,
  "changed_by" uuid NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "venue_hold_rules_whole_check"
    CHECK (num_nonnulls("decide_days", "decide_time", "next_step", "next_step_days_before", "friday_before") IN (0, 5)),
  CONSTRAINT "venue_hold_rules_days_check" CHECK ("decide_days" BETWEEN 1 AND 365),
  CONSTRAINT "venue_hold_rules_time_check" CHECK ("decide_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT "venue_hold_rules_words_check" CHECK ("next_step" ~ '[^[:space:]]'),
  CONSTRAINT "venue_hold_rules_step_check" CHECK ("next_step_days_before" >= 0 AND "next_step_days_before" < "decide_days"),
  CONSTRAINT "venue_hold_rules_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
