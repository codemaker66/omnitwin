-- When a venue's clients usually pay (T-NNN, 29 December 2026).
-- 0138 at journal idx 133. It lands after 0135 (decisions on tight gangways).
-- A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "venue_payment_plans" holds one row for each venue that has set it. No row
-- is written here, for any venue.
--
--   parts        the payments that the first version of a proposal starts
--                with, in their order: for each its share and when it is due.
--                No amount and no date, which are one booking's own. Empty is
--                a venue that has said that a first version starts without.
--   revision     counts the saves, so that one made over payments that
--                somebody changed meanwhile is refused.
--   updated_by, updated_at
--                who saved last and when. An id without a key, as in
--                "venue_billing_details", so that no change to an account
--                can rewrite it.
--
-- What the database holds by itself, whichever code writes: one to six
-- payments in a list, and the last of them the rest. A CHECK lets an empty
-- value through, so it is written to answer true or false. The words of each
-- payment are held by the one schema that reads and writes them.
--
-- Locks. One new table; its key takes a brief lock on venues. A lock it cannot
-- have in five seconds fails the deploy, leaving the database as it was. The
-- limit is reset at the file's end.
--
-- The release before this one never looks at the table.
--
-- Going back. Once this has run, this file, its journal entry and the table
-- stay, whatever else of the release is taken back: a build whose journal
-- lacks a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts).
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_payment_plans" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "parts" jsonb,
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "venue_payment_plans_revision_check" CHECK ("revision" >= 1),
  CONSTRAINT "venue_payment_plans_parts_check" CHECK (
    "parts" IS NULL OR (
      CASE WHEN jsonb_typeof("parts") = 'array' THEN jsonb_array_length("parts") BETWEEN 1 AND 6 ELSE false END
      AND coalesce("parts" -> -1 -> 'share' ->> 'of' = 'rest', false)))
);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
