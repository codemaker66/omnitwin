-- Who the venue is on paper, and how its prices stand with VAT (T-1162, 28 December 2026).
-- 0134 at journal idx 131. It lands after 0133 (who knows the guest numbers).
-- A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "venue_billing_details" holds one row for each venue that has written any of
-- it down. No row is written here, for any venue.
--
--   legal_name, billing_address, company_number, bill_contact
--                      what stands on a paper about money. The address keeps
--                      its lines. For a venue run by one person the name and
--                      the address are that person's own.
--   vat_basis          how the prices on the venue's list and in its quotes
--                      are written: 'included' with VAT in them, 'added'
--                      before VAT, or 'not_registered'. Empty is a venue that
--                      has not said, about which nothing may be said.
--   vat_number         GB and nine or twelve digits. Its form alone is held.
--   usual_vat_treatment
--                      for every price and line that says nothing else.
--   whole_booking_occasions
--                      the occasions whose every line is at the standard rate.
--   vat_basis_changed_at
--                      when a stated basis last became another. Empty after
--                      the first statement.
--   revision           counts the saves, so that one made over details that
--                      somebody changed meanwhile is refused.
--   updated_by, updated_at
--                      who saved last and when. An id without a key, as in
--                      "venue_contract_terms", so that no change to an account
--                      can rewrite it.
--
-- The other columns are where a price, a quote and its lines keep their VAT.
-- Nothing writes them yet; empty is "not stated" on all three.
--
--   pricing_rules.vat_treatment      empty: the venue's usual.
--   quotes.vat_basis, .vat_minor     how its lines are written, and what of
--                                    its total is VAT.
--   quote_line_items.vat_treatment, .vat_rate_bp, .vat_minor
--                                    the rate in hundredths of a percent, as
--                                    it was on the day, and the VAT of the line.
--
-- What the database holds by itself, whichever code writes. A CHECK lets an
-- empty value through, so each of these is written to answer true or false:
--
--   A venue is registered with a number and a usual VAT, or it has neither.
--   One that is not registered, or has not said, names no occasion.
--   A quote says its basis and its VAT, or neither. Where VAT is added the
--   total is the subtotal with it; otherwise the two are the same. A venue
--   that is not registered charges none.
--   A line says all three or none. Only 'standard' and 'reduced' have a rate.
--   Its VAT lies between what the rate finds inside its price and what it puts
--   on top of it, a penny either side: that catches a wrong rate or a wrong
--   line, and leaves the sum itself to the one place that works it out.
--
-- Nothing is held of a quote that says nothing of VAT, so no row of today can
-- fail this file.
--
-- Locks. One new table; its key takes a brief lock on venues. The new columns
-- have no default, so no row is rewritten; each new check reads its table once
-- while it is held. A lock it cannot have in five seconds fails the deploy,
-- leaving the database as it was. The limit is reset at the file's end.
--
-- The release before this one never looks at the table, names its columns when
-- it reads, and leaves the new ones empty when it writes.
--
-- Going back. Once this has run, this file, its journal entry, the table and
-- the columns stay, whatever else of the release is taken back: a build whose
-- journal lacks a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts).
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_billing_details" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "legal_name" varchar(200),
  "billing_address" varchar(500),
  "company_number" varchar(20),
  "bill_contact" varchar(200),
  "vat_basis" varchar(20),
  "vat_number" varchar(14),
  "usual_vat_treatment" varchar(20),
  "whole_booking_occasions" text[] NOT NULL DEFAULT '{}',
  "vat_basis_changed_at" timestamp with time zone,
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "venue_billing_details_words_check" CHECK (
    coalesce("legal_name", 'none') ~ '[^[:space:]]' AND coalesce("billing_address", 'none') ~ '[^[:space:]]'
    AND coalesce("company_number", 'none') ~ '[^[:space:]]' AND coalesce("bill_contact", 'none') ~ '[^[:space:]]'),
  CONSTRAINT "venue_billing_details_basis_check"
    CHECK (coalesce("vat_basis", 'not_registered') IN ('included', 'added', 'not_registered')),
  CONSTRAINT "venue_billing_details_registered_check" CHECK (
    (coalesce("vat_basis", '') IN ('included', 'added')) = ("vat_number" IS NOT NULL)
    AND ("vat_number" IS NOT NULL) = ("usual_vat_treatment" IS NOT NULL)),
  CONSTRAINT "venue_billing_details_number_check"
    CHECK (coalesce("vat_number", 'GB000000000') ~ '^GB([0-9]{9}|[0-9]{12})$'),
  CONSTRAINT "venue_billing_details_usual_check"
    CHECK (coalesce("usual_vat_treatment", 'standard') IN ('standard', 'reduced', 'zero', 'exempt', 'outside')),
  CONSTRAINT "venue_billing_details_occasions_check" CHECK (
    array_position("whole_booking_occasions", NULL) IS NULL
    AND (cardinality("whole_booking_occasions") = 0 OR coalesce("vat_basis", '') IN ('included', 'added'))),
  CONSTRAINT "venue_billing_details_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "pricing_rules"
  ADD COLUMN "vat_treatment" varchar(20),
  ADD CONSTRAINT "pricing_rules_vat_treatment_check"
    CHECK (coalesce("vat_treatment", 'standard') IN ('standard', 'reduced', 'zero', 'exempt', 'outside'));
--> statement-breakpoint
ALTER TABLE "quotes"
  ADD COLUMN "vat_basis" varchar(20),
  ADD COLUMN "vat_minor" integer,
  ADD CONSTRAINT "quotes_vat_whole_check" CHECK (num_nonnulls("vat_basis", "vat_minor") IN (0, 2)),
  ADD CONSTRAINT "quotes_vat_basis_check"
    CHECK (coalesce("vat_basis", 'not_registered') IN ('included', 'added', 'not_registered')),
  ADD CONSTRAINT "quotes_vat_amount_check"
    CHECK (coalesce("vat_minor", 0) >= 0 AND (coalesce("vat_basis", '') <> 'not_registered' OR coalesce("vat_minor", 0) = 0)),
  ADD CONSTRAINT "quotes_vat_total_check" CHECK (
    "vat_basis" IS NULL
    OR "total_minor"::bigint = "subtotal_minor"::bigint + CASE WHEN "vat_basis" = 'added' THEN coalesce("vat_minor", 0) ELSE 0 END);
--> statement-breakpoint
ALTER TABLE "quote_line_items"
  ADD COLUMN "vat_treatment" varchar(20),
  ADD COLUMN "vat_rate_bp" integer,
  ADD COLUMN "vat_minor" integer,
  ADD CONSTRAINT "quote_line_items_vat_whole_check"
    CHECK (num_nonnulls("vat_treatment", "vat_rate_bp", "vat_minor") IN (0, 3)),
  ADD CONSTRAINT "quote_line_items_vat_treatment_check"
    CHECK (coalesce("vat_treatment", 'standard') IN ('standard', 'reduced', 'zero', 'exempt', 'outside')),
  ADD CONSTRAINT "quote_line_items_vat_rate_check" CHECK (
    coalesce("vat_rate_bp", 0) BETWEEN 0 AND 10000
    AND ("vat_treatment" IS NULL OR ("vat_treatment" IN ('standard', 'reduced')) = (coalesce("vat_rate_bp", 0) > 0))),
  ADD CONSTRAINT "quote_line_items_vat_amount_check" CHECK (
    coalesce("vat_minor", 0) >= 0
    AND ("vat_treatment" IS NULL OR "vat_treatment" IN ('standard', 'reduced') OR coalesce("vat_minor", 0) = 0)
    AND (
      "vat_treatment" IS NULL
      OR (coalesce("vat_minor", 0)::bigint + 1) * (10000 + coalesce("vat_rate_bp", 0)) >= "line_total_minor"::bigint * coalesce("vat_rate_bp", 0)
      AND (coalesce("vat_minor", 0)::bigint - 1) * 10000 <= "line_total_minor"::bigint * coalesce("vat_rate_bp", 0)));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
