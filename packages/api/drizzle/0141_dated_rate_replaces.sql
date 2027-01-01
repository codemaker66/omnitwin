-- Which charge a rate for particular dates takes the place of (T-947, 31 December 2026).
-- 0141 at journal idx 133. A renumber changes this file's name, this line, and
-- the journal entry's tag, idx and `when`. Its `when` must be strictly later
-- than the entry before it: drizzle applies a migration only when its `when`
-- is later than the last one applied, so an equal value is skipped.
--
-- A dated rate took the place of every rate for more dates of its room, its
-- time of day and its way of charging: a price for one evening's hire put the
-- cleaning of that evening out of the money too. It now says what it is for:
--
--   replaces_kind      'rate': it takes the place of one charge, named beside
--                      it. 'none': of no charge, it is added on its dates.
--                      Empty: nobody has said, and the rule stands as it was.
--   replaces_rule_id   the charge, for 'rate' alone. A rate of the same venue:
--                      the key holds both, so another venue's cannot be named.
--
-- What the database leaves to the service: that the charge is of the same
-- room, time and way of charging, is for more dates and is not retired. It may
-- stop being so later, and that change is not refused: on a date on which the
-- charge is not there, the rate goes by the rule as it was, and the price list
-- asks which one it is for.
--
-- No answer is written here, also where only one charge could be meant: what a
-- rate is for is somebody's to say. An answer that nobody gave would stand as if
-- it had been given, and would be charged on top of a hire that is put on the
-- list later. Every rate stays empty, so no price moves by this file.
--
-- Locks. pricing_rules alone, from the first statement to the end of the
-- migrate run: a price list, whose rows are few. A lock it cannot have in five
-- seconds fails the deploy, leaving the database as it was. The limit is reset
-- at the file's end.
--
-- The release before this one names its columns when it writes and leaves these
-- as they are: empty on a new rate, unchanged on one it changes. It prices by
-- the rule as it was.
--
-- Going back. Once this has run, this file, its journal entry and the columns
-- stay, whatever else of the release is taken back: a build whose journal lacks
-- a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts).
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "pricing_rules"
  ADD COLUMN "replaces_kind" varchar(8),
  ADD COLUMN "replaces_rule_id" uuid,
  ADD CONSTRAINT "pricing_rules_id_venue_unique" UNIQUE ("id", "venue_id");
--> statement-breakpoint
-- A CHECK lets an empty answer through, so each part is written to answer true or false.
ALTER TABLE "pricing_rules"
  ADD CONSTRAINT "pricing_rules_replaces_check" CHECK (
    CASE
      WHEN "replaces_kind" IS NULL OR "replaces_kind" = 'none' THEN "replaces_rule_id" IS NULL
      WHEN "replaces_kind" = 'rate' THEN "replaces_rule_id" IS NOT NULL AND "replaces_rule_id" <> "id"
      ELSE false
    END),
  ADD CONSTRAINT "pricing_rules_replaces_venue_fk"
    FOREIGN KEY ("replaces_rule_id", "venue_id") REFERENCES "pricing_rules" ("id", "venue_id");
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
