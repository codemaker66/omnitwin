-- Payments the venue took itself (T-943, 24 December 2026).
-- 0122 at journal idx 119. It lands after 0121 (the plan format). A renumber
-- changes this file's name, this line, and the journal entry's tag, idx and
-- `when`. Its `when` must be strictly later than the entry before it: drizzle
-- applies a migration only when its `when` is later than the last one applied,
-- so an equal value is skipped.
--
-- "payments" holds one row for each movement of money a colleague writes down
-- on an accepted proposal: a deposit paid by bank transfer, a card taken over
-- the phone, cash, a cheque, and money given back. What a client pays through
-- Stripe is not here: that is "deposit_payments", which Stripe alone writes.
--
--   kind               received, given_back, or reversal: a row that takes an
--                      earlier one back.
--   proposal_id        what it was paid for, held to the row's own venue. The
--                      event is the proposal's: a second copy of it here could
--                      come to disagree.
--   amount_minor       whole pence, always more than nothing. The kind says
--                      which way it went.
--   method, paid_on    how it was paid, and the day on the venue's calendar.
--                      A reversal has neither: it moved no money.
--   deposit_request_id the deposit it was paid against, held to the same
--                      proposal; empty for money not set against one.
--   reference, note    free words, which can name somebody. They alone can be
--                      taken out later (words_removed_at).
--   reverses_id, reverses_kind, reason
--                      on a reversal: which row it takes back, what that row
--                      was, and why.
--   idempotency_key    the press that wrote it, so a second one finds it.
--   recorded_by        who wrote it down, kept as an id without a key, as a
--                      contract's is, so that no change to an account can
--                      rewrite the record.
--   recorded_at        the clock when the row was written, not when its
--                      transaction began: two colleagues who record on one
--                      proposal wait for each other, and the order of the rows
--                      is the order in which they were let through.
--
-- What the database holds by itself, whichever code writes:
--
--   A row is never changed, deleted or truncated. The one change let through
--   takes the free words out, for a person who asks to be forgotten, and
--   changes nothing else.
--   A reversal is held to the row it takes back by one key over its id,
--   venue, proposal, kind, amount and currency, so it cannot take back a part
--   of it, or another venue's. The kind it names is received or given_back,
--   so a reversal cannot be reversed: the payment is recorded again. And one
--   row is taken back once.
--   One press is kept once at a venue.
--
-- What it leaves to the service, which holds the proposal's row while it
-- looks: that the proposal was accepted, that no more is given back than was
-- taken, and that the day is not tomorrow on the venue's own calendar. The
-- check here allows one day past the day in UTC, for a venue east of it.
--
-- Locks. A new table, and one new index on "proposal_deposit_requests" for the
-- key above, which holds back writes to that small table while it is built.
-- The keys take a brief lock on proposals, venues and the requests. A lock it
-- cannot have in five seconds fails the deploy, leaving the database as it
-- was. The limit is reset at the file's end. No row of today is read by any
-- statement here except to build that index, and none is changed.
--
-- The release before this one never looks at the table.
--
-- To reverse, only while "payments" is empty (what is in it is the venue's
-- record of money it took, and must be kept as its books are):
--   DROP TABLE "payments";
--   DROP FUNCTION "payments_guard_update"();
--   DROP FUNCTION "payments_deny_removal"();
--   DROP INDEX "proposal_deposit_requests_id_proposal_venue_idx";
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_deposit_requests_id_proposal_venue_idx"
  ON "proposal_deposit_requests" ("id", "proposal_id", "venue_id");
--> statement-breakpoint
CREATE TABLE "payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "proposal_id" uuid NOT NULL,
  "kind" varchar(20) NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" varchar(3) NOT NULL,
  "method" varchar(20),
  "paid_on" date,
  "deposit_request_id" uuid,
  "reference" varchar(140),
  "note" varchar(500),
  "words_removed_at" timestamp with time zone,
  "reverses_id" uuid,
  "reverses_kind" varchar(20),
  "reason" varchar(20),
  "idempotency_key" uuid NOT NULL,
  "recorded_by" uuid NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "payments_proposal_venue_fk"
    FOREIGN KEY ("proposal_id", "venue_id") REFERENCES "proposals"("id", "venue_id"),
  CONSTRAINT "payments_deposit_request_fk"
    FOREIGN KEY ("deposit_request_id", "proposal_id", "venue_id")
    REFERENCES "proposal_deposit_requests"("id", "proposal_id", "venue_id"),
  CONSTRAINT "payments_reversal_target_unique" UNIQUE ("id", "venue_id", "proposal_id", "kind", "amount_minor", "currency"),
  CONSTRAINT "payments_reverses_fk"
    FOREIGN KEY ("reverses_id", "venue_id", "proposal_id", "reverses_kind", "amount_minor", "currency")
    REFERENCES "payments"("id", "venue_id", "proposal_id", "kind", "amount_minor", "currency"),
  CONSTRAINT "payments_reversed_once" UNIQUE ("reverses_id"),
  CONSTRAINT "payments_one_press" UNIQUE ("venue_id", "idempotency_key"),
  CONSTRAINT "payments_kind_check" CHECK ("kind" IN ('received', 'given_back', 'reversal')),
  CONSTRAINT "payments_amount_check" CHECK ("amount_minor" BETWEEN 1 AND 100000000),
  CONSTRAINT "payments_currency_shape" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "payments_method_check" CHECK ("method" IS NULL OR "method" IN ('bank_transfer', 'card', 'cash', 'cheque')),
  CONSTRAINT "payments_reason_check" CHECK ("reason" IS NULL OR "reason" IN ('wrong_amount', 'wrong_booking', 'entered_twice', 'did_not_clear', 'other')),
  -- A payment says how and when; a reversal says what it takes back and why. Neither carries the other's.
  CONSTRAINT "payments_shape_check" CHECK (
    CASE WHEN "kind" = 'reversal'
      THEN num_nonnulls("reverses_id", "reverses_kind", "reason") = 3
        AND num_nonnulls("method", "paid_on", "deposit_request_id", "reference") = 0
        AND "reverses_kind" IN ('received', 'given_back')
      ELSE num_nonnulls("method", "paid_on") = 2
        AND num_nonnulls("reverses_id", "reverses_kind", "reason") = 0
    END),
  CONSTRAINT "payments_paid_on_check" CHECK ("paid_on" IS NULL OR "paid_on" <= ("recorded_at" AT TIME ZONE 'UTC')::date + 1),
  CONSTRAINT "payments_words_check" CHECK ("reference" <> '' AND "note" <> ''),
  CONSTRAINT "payments_other_reason_check" CHECK ("reason" <> 'other' OR "note" IS NOT NULL OR "words_removed_at" IS NOT NULL),
  CONSTRAINT "payments_words_removed_check" CHECK ("words_removed_at" IS NULL OR num_nonnulls("reference", "note") = 0)
);
--> statement-breakpoint
-- A proposal's records in the order they were written.
CREATE INDEX "payments_proposal_idx" ON "payments" ("proposal_id", "recorded_at");
--> statement-breakpoint
CREATE INDEX "payments_deposit_request_idx" ON "payments" ("deposit_request_id") WHERE "deposit_request_id" IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION "payments_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  words CONSTANT text[] := ARRAY['reference', 'note', 'words_removed_at'];
BEGIN
  -- An update that changes nothing changes nothing (a bulk erasure meets rows already done).
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  -- Only a row that still has words: one whose words are gone has none (payments_words_removed_check).
  IF num_nonnulls(OLD."reference", OLD."note") > 0 AND NEW."words_removed_at" IS NOT NULL
    AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A recorded payment is never changed: take it back with a reversal'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "payments_guard_update"
  BEFORE UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION "payments_guard_update"();
--> statement-breakpoint
CREATE FUNCTION "payments_deny_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'A recorded payment is never removed: take it back with a reversal'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "payments_no_delete"
  BEFORE DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION "payments_deny_removal"();
--> statement-breakpoint
CREATE TRIGGER "payments_no_truncate"
  BEFORE TRUNCATE ON "payments"
  FOR EACH STATEMENT EXECUTE FUNCTION "payments_deny_removal"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
