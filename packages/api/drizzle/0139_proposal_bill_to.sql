-- Whom an accepted proposal's invoices are made out to (T-NNN, 29 December 2026).
-- 0139 at journal idx 134. It lands after 0138 (a venue's usual payments).
-- A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "proposal_bill_to" holds one row for each proposal whose client or office has
-- said it. No row is written here, for any proposal: until somebody says,
-- nothing is on record.
--
--   name, address, reference
--                the words an invoice is to carry: a name, the lines of an
--                address, and the client's own reference if they need one on
--                it. An invoice copies them as they stand, so they are kept
--                tidied, with no space at either end.
--   given_by     whose words they are: the client's, from their link, or the
--                venue's, as the office wrote them down.
--   revision     counts the saves, so that one made over words that somebody
--                changed meanwhile is refused. An erasure counts too.
--   updated_by, updated_at
--                which colleague wrote them down, and when they were last
--                saved. An id without a key, as in "venue_billing_details", so
--                that no change to an account can rewrite it. Empty exactly
--                where the client gave them.
--
-- The row goes with its proposal, and holds it at its own venue by one key.
--
-- Locks. One new table; its key takes a brief lock on proposals. A lock it
-- cannot have in five seconds fails the deploy, leaving the database as it was.
-- The limit is reset at the file's end.
--
-- The release before this one never looks at the table.
--
-- Going back. Once this has run, this file, its journal entry and the table
-- stay, whatever else of the release is taken back: a build whose journal
-- lacks a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts). An erasure made by a build from before
-- it does not know the table, so what it keeps about that person is taken out
-- by hand (docs/operations/erasure-requests.md).
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "proposal_bill_to" (
  "proposal_id" uuid PRIMARY KEY NOT NULL,
  "venue_id" uuid NOT NULL,
  "name" varchar(200) NOT NULL,
  "address" varchar(500) NOT NULL,
  "reference" varchar(60),
  "given_by" varchar(10) NOT NULL,
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "proposal_bill_to_proposal_venue_fk" FOREIGN KEY ("proposal_id", "venue_id") REFERENCES "proposals"("id", "venue_id") ON DELETE CASCADE,
  CONSTRAINT "proposal_bill_to_words_check" CHECK (
    "name" <> '' AND "name" = btrim("name", E' \t\r\n')
    AND "address" <> '' AND "address" = btrim("address", E' \t\r\n')
    AND ("reference" IS NULL OR ("reference" <> '' AND "reference" = btrim("reference", E' \t\r\n')))),
  CONSTRAINT "proposal_bill_to_given_by_check" CHECK ("given_by" IN ('client', 'venue')),
  CONSTRAINT "proposal_bill_to_by_whom_check" CHECK (("given_by" = 'venue') = ("updated_by" IS NOT NULL)),
  CONSTRAINT "proposal_bill_to_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
