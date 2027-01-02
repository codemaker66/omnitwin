-- Which payment it was that money went back of (T-NNN, 1 January 2027).
-- 0142 at journal idx 136. It lands after 0140 (where a venue is paid). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped.
--
-- Money given back was written down against a deposit, or against none. Of
-- two payments against one deposit that does not say which of them it was,
-- and money given back of a card payment could not be written down at all.
-- From here a "given_back" row can name its payment:
--
--   returns_id         the payment the venue wrote down itself: a "received"
--                      row of the same venue and proposal.
--   returns_kind       always 'received' beside it, so that the key below
--                      holds the row it names to that kind.
--   returns_card_id    or the payment the client made by card: a row of
--                      "deposit_payments", of the deposit this row is against.
--
-- What the database holds by itself, whichever code writes:
--
--   A row names one payment, or none, never two; only money given back names
--   any. The payment is the same venue's and the same proposal's. A payment
--   by card is held to the deposit the row is against, and that one to the
--   proposal (payments_deposit_request_fk).
--
-- What it leaves to the service, which holds the proposal's row while it
-- looks: that a payment named still stands, that no more goes back of it than
-- is left, with what the card company gave back counted, and that a payment
-- is not taken back while money given back of it stands.
--
-- No answer is written for anybody. Every row from before names none, and is
-- counted as it was. Who knows which payment it was says so on the page, and
-- that takes the old row back and writes it again with its payment.
--
-- Locks. Three empty columns, which rewrite nothing; one unique index on each
-- of two small tables, for the keys; and a look through "payments" for the
-- check and the keys. All three statements hold back writes to their table,
-- and the two on "payments" its reads too, for as long as they take. A lock
-- that cannot be had in five seconds fails the deploy, leaving the database
-- as it was. The limit is reset at the file's end.
--
-- The release before this one never looks at the columns. It writes money
-- given back without them, which is allowed, and where a row names a card
-- payment it goes on counting that money as held by card and the row as money
-- of the venue's own.
--
-- Going back. Once this has run, this file, its journal entry and the columns
-- stay, whatever else of the release is taken back: a build whose journal
-- lacks a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts). What is in the columns is the venue's
-- record of its money.
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "deposit_payments"
  ADD CONSTRAINT "deposit_payments_return_target_unique" UNIQUE ("id", "deposit_request_id", "venue_id");
--> statement-breakpoint
ALTER TABLE "payments"
  ADD COLUMN "returns_id" uuid,
  ADD COLUMN "returns_kind" varchar(20),
  ADD COLUMN "returns_card_id" uuid,
  ADD CONSTRAINT "payments_return_target_unique" UNIQUE ("id", "venue_id", "proposal_id", "kind"),
  ADD CONSTRAINT "payments_returns_check" CHECK (
    CASE WHEN "kind" = 'given_back'
      THEN num_nonnulls("returns_id", "returns_card_id") <= 1
        AND num_nonnulls("returns_id", "returns_kind") IN (0, 2)
        AND coalesce("returns_kind", 'received') = 'received'
        AND ("returns_card_id" IS NULL OR "deposit_request_id" IS NOT NULL)
      ELSE num_nonnulls("returns_id", "returns_kind", "returns_card_id") = 0
    END);
--> statement-breakpoint
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_returns_fk"
    FOREIGN KEY ("returns_id", "venue_id", "proposal_id", "returns_kind")
    REFERENCES "payments"("id", "venue_id", "proposal_id", "kind"),
  ADD CONSTRAINT "payments_returns_card_fk"
    FOREIGN KEY ("returns_card_id", "deposit_request_id", "venue_id")
    REFERENCES "deposit_payments"("id", "deposit_request_id", "venue_id");
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
