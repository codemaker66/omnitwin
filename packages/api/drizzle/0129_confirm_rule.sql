-- The venue's rule for confirming a booking, and what each confirmation
-- rested on (T-1116, 26 December 2026).
-- 0129 at journal idx 125. It lands after 0125 (payments the venue took
-- itself). A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- "venue_confirm_rules" holds one row for each venue that has set a rule:
-- what must be on record before a provisional booking is confirmed. No row is
-- written here, for any venue: a venue without one confirms as it does today.
--
--   needs_accepted     the proposal is accepted.
--   needs_signed       its agreement is signed.
--   needs_deposit      its deposit is received.
--                      All three false is a rule that was turned off: the row
--                      stays, so that its counter goes on.
--   allows_exception   a booking may be confirmed without all of it, for a
--                      reason that is kept.
--   revision           counts the changes, so that a save made over a rule
--                      somebody changed meanwhile is refused.
--   changed_by, changed_at
--                      who made the last change and when. An id without a key,
--                      as a payment's is, so that no change to an account can
--                      rewrite it.
--
-- "booking_confirmations" holds one row for each confirmation made under a
-- rule, written in the transaction that confirms the booking.
--
--   booking_id         held to the row's own venue.
--   needs_*, allows_exception, rule_revision
--                      the rule as it stood at that moment.
--   basis              each fact, met or not, with the id, version and time of
--                      the record it was read from, and the deposit's sums.
--                      No name, address or free word is in it.
--   is_exception, exception_reason
--                      it was confirmed without all of what the rule asked
--                      for, and why. The reason is free words, which can name
--                      somebody. It alone can be taken out later
--                      (reason_removed_at).
--   told               how many other holds stood at that time, whose owners
--                      were told.
--   confirmed_by       an id without a key.
--   confirmed_at       the clock when the row was written, not when its
--                      transaction began: two who confirm at one moment wait
--                      for each other.
--
-- What the database holds by itself, whichever code writes:
--
--   A confirmation is never changed, deleted or truncated. The one change let
--   through takes the reason out, for a person who asks to be forgotten, and
--   changes nothing else.
--   An exception has a reason, or had one; a confirmation that met the rule
--   has none.
--
-- What it leaves to the service, which holds the booking, the proposals and
-- the card payments while it looks: that the rule was met, or that the venue
-- allowed an exception.
--
-- Locks. Two new tables. Their keys take a brief lock on venues and bookings.
-- A lock it cannot have in five seconds fails the deploy, leaving the database
-- as it was. The limit is reset at the file's end. No row of today is read or
-- changed.
--
-- The release before this one never looks at either table.
--
-- To reverse, only while "booking_confirmations" is empty (what is in it is the
-- venue's record of what its bookings were confirmed on):
--   DROP TABLE "booking_confirmations";
--   DROP FUNCTION "booking_confirmations_guard_update"();
--   DROP FUNCTION "booking_confirmations_deny_removal"();
--   DROP TABLE "venue_confirm_rules";
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_confirm_rules" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "needs_accepted" boolean NOT NULL,
  "needs_signed" boolean NOT NULL,
  "needs_deposit" boolean NOT NULL,
  "allows_exception" boolean NOT NULL,
  "revision" integer NOT NULL,
  "changed_by" uuid NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "venue_confirm_rules_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "booking_confirmations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "booking_id" uuid NOT NULL,
  "needs_accepted" boolean NOT NULL,
  "needs_signed" boolean NOT NULL,
  "needs_deposit" boolean NOT NULL,
  "allows_exception" boolean NOT NULL,
  "rule_revision" integer NOT NULL,
  "basis" jsonb NOT NULL,
  "is_exception" boolean NOT NULL,
  "exception_reason" varchar(500),
  "reason_removed_at" timestamp with time zone,
  "told" integer NOT NULL DEFAULT 0,
  "confirmed_by" uuid NOT NULL,
  "confirmed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "booking_confirmations_booking_venue_fk"
    FOREIGN KEY ("booking_id", "venue_id") REFERENCES "bookings"("id", "venue_id"),
  CONSTRAINT "booking_confirmations_rule_check" CHECK ("needs_accepted" OR "needs_signed" OR "needs_deposit"),
  CONSTRAINT "booking_confirmations_basis_check" CHECK (jsonb_typeof("basis") = 'object'),
  CONSTRAINT "booking_confirmations_told_check" CHECK ("told" >= 0),
  CONSTRAINT "booking_confirmations_reason_check" CHECK (
    CASE WHEN "is_exception"
      THEN "allows_exception" AND num_nonnulls("exception_reason", "reason_removed_at") = 1
      ELSE num_nonnulls("exception_reason", "reason_removed_at") = 0
    END),
  CONSTRAINT "booking_confirmations_reason_words_check" CHECK ("exception_reason" <> '')
);
--> statement-breakpoint
-- A booking's confirmations in the order they were made.
CREATE INDEX "booking_confirmations_booking_idx" ON "booking_confirmations" ("booking_id", "confirmed_at");
--> statement-breakpoint
-- The reasons still there, for an erasure that looks for a name in them.
CREATE INDEX "booking_confirmations_reason_idx" ON "booking_confirmations" ("venue_id") WHERE "exception_reason" IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION "booking_confirmations_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  words CONSTANT text[] := ARRAY['exception_reason', 'reason_removed_at'];
BEGIN
  -- An update that changes nothing changes nothing (a bulk erasure meets rows already done).
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  -- Only a row that still has its reason: one whose reason is gone has none (booking_confirmations_reason_check).
  IF OLD."exception_reason" IS NOT NULL AND NEW."reason_removed_at" IS NOT NULL
    AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'What a booking was confirmed on is never changed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "booking_confirmations_guard_update"
  BEFORE UPDATE ON "booking_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "booking_confirmations_guard_update"();
--> statement-breakpoint
CREATE FUNCTION "booking_confirmations_deny_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'What a booking was confirmed on is never removed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "booking_confirmations_no_delete"
  BEFORE DELETE ON "booking_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "booking_confirmations_deny_removal"();
--> statement-breakpoint
CREATE TRIGGER "booking_confirmations_no_truncate"
  BEFORE TRUNCATE ON "booking_confirmations"
  FOR EACH STATEMENT EXECUTE FUNCTION "booking_confirmations_deny_removal"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
