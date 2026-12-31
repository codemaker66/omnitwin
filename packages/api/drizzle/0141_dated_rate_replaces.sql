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
-- Which rates are written here. No price may move by this file, so it says only
-- what is certain: a rate with a date, whose room, time and way of charging have
-- exactly one other rate for more dates that shares a date with it, where that
-- one is there on every date of it. The money is the same before and after.
-- Where there are several, or they change over its dates, it stays empty and
-- the price list asks. A rate that is paused counts, on either side, as it may
-- be put back in use. One that is retired does not, and none is written.
--
-- A quote, a proposal and a template keep lines of their own. None is read here.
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
-- How many dates a rate is for is counted as the product counts it (datedSpan
-- in packages/types/src/pricing-desk.ts): an open end is further off than any date.
WITH "listed" AS (
  SELECT "id", "venue_id", "space_id", "type", "applies_from", "applies_until",
    "valid_from" IS NOT NULL OR "valid_to" IS NOT NULL AS "dated",
    COALESCE("valid_from", '-infinity'::date) AS "first",
    COALESCE("valid_to", 'infinity'::date) AS "last",
    COALESCE("valid_to" - '1970-01-01'::date, 1000000000) - COALESCE("valid_from" - '1970-01-01'::date, -1000000000) AS "span"
  FROM "pricing_rules"
  WHERE "deleted_at" IS NULL
), "certain" AS (
  SELECT "rate"."id", (array_agg("wider"."id"))[1] AS "made_for"
  FROM "listed" AS "rate"
  JOIN "listed" AS "wider"
    ON "wider"."venue_id" = "rate"."venue_id"
    AND "wider"."space_id" IS NOT DISTINCT FROM "rate"."space_id"
    AND "wider"."type" = "rate"."type"
    AND "wider"."applies_from" IS NOT DISTINCT FROM "rate"."applies_from"
    AND "wider"."applies_until" IS NOT DISTINCT FROM "rate"."applies_until"
    AND "wider"."span" > "rate"."span"
    AND "wider"."first" <= "rate"."last"
    AND "wider"."last" >= "rate"."first"
  WHERE "rate"."dated"
  GROUP BY "rate"."id"
  HAVING count(*) = 1
    AND bool_and("wider"."first" <= "rate"."first" AND "wider"."last" >= "rate"."last")
)
UPDATE "pricing_rules"
SET "replaces_kind" = 'rate', "replaces_rule_id" = "certain"."made_for"
FROM "certain"
WHERE "pricing_rules"."id" = "certain"."id";
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
