-- Agreements that prepare themselves, and signatures the office writes down
-- (T-1115, 26 December 2026).
-- 0128 at journal idx 125. It lands after 0125 (payments the venue took
-- itself). A renumber changes this file's name, this line, and the journal
-- entry's tag, idx and `when`. Its `when` must be strictly later than the
-- entry before it: drizzle applies a migration only when its `when` is later
-- than the last one applied, so an equal value is skipped.
--
-- 1. "venue_contract_terms" holds the venue's own terms, once: one row a
--    venue, written by an administrator or a manager. An agreement is prepared
--    from them when a client accepts. No row, or a row whose terms are empty,
--    prepares none. "revision" goes up by one with each save, so that a page
--    that is behind is refused. "updated_by" is an id without a key, as a
--    contract's writer is.
--
-- 2. "proposal_contract_signatures" keeps what it holds, and takes a second
--    kind of row beside the client's own:
--
--      given              link (the client pressed Sign on their link, as every
--                         row before this file), or recorded (the venue wrote
--                         down a signature given another way).
--      how, signed_on     on a recorded one: on paper, by email or by phone,
--                         and the day, on the venue's calendar.
--      recorded_by        who wrote it down, an id without a key.
--      idempotency_key    the press that wrote it, so a second one finds it.
--      follows_id         the signature this one comes after, when that one was
--                         taken back.
--
--    A client's own signature still has its email address and the words agreed
--    to; a recorded one has neither. Nobody ticked those words.
--
-- 3. "proposal_contract_signature_withdrawals" takes a recorded signature back,
--    once, with the reason. It names the kind it takes back, and one key holds
--    that to the signature's own, so a client's signature cannot be taken back
--    whichever code asks.
--
-- 4. "proposal_contract_signature_notes" holds the free words written beside a
--    recorded signature. They have a table of their own because a signature is
--    never changed, and words that name somebody have to be able to go.
--
-- 5. "proposal_status_history" takes how and on which day a client told the
--    venue that they accept, on a line the venue wrote. Empty on every other.
--
-- What the database holds by itself, whichever code writes:
--
--   At most one signature stands on an agreement. The first of an agreement is
--   the only one that comes after none. Every other comes after one that was
--   really taken back, by a key to that row, and no two come after the same.
--   A signature of either kind is bound to the hash of the agreement signed,
--   as before, and is never changed or removed: its triggers stand as 0104
--   made them.
--   A taking back and a note are never changed either, but for their free
--   words, which can be taken out, and never removed.
--   One press is kept once at a venue.
--
-- What it leaves to the service, which holds the proposal's row while it
-- looks: that the agreement is the latest one, that the proposal is accepted,
-- and that the day is not tomorrow on the venue's own calendar. The check here
-- allows one day past the day in UTC, for a venue east of it.
--
-- Locks. New columns that are empty or have a constant default, so no row is
-- rewritten; indexes and checks over the signatures, a small table, and one
-- check over the proposals' history. A lock it cannot have in five seconds
-- fails the deploy, leaving the database as it was. The limit is reset at the
-- file's end.
--
-- The release before this one reads every signature as the client's own. It
-- writes none that this file refuses: one given on the link says nothing of the
-- new columns, and their defaults are the client's.
--
-- To reverse, only while no signature is recorded, no terms are kept and no
-- acceptance the venue wrote down says how it came (each is the venue's record
-- and must be kept):
--   DROP TABLE "proposal_contract_signature_notes";
--   ALTER TABLE "proposal_contract_signatures" DROP CONSTRAINT "proposal_contract_signatures_follows_fk";
--   DROP TABLE "proposal_contract_signature_withdrawals";
--   DROP FUNCTION "proposal_contract_signature_words_guard"();
--   DROP FUNCTION "proposal_contract_signature_words_kept"();
--   DROP INDEX "proposal_contract_signatures_first_of_version";
--   DROP INDEX "proposal_contract_signatures_one_after";
--   ALTER TABLE "proposal_contract_signatures"
--     DROP COLUMN "given", DROP COLUMN "how", DROP COLUMN "signed_on",
--     DROP COLUMN "recorded_by", DROP COLUMN "idempotency_key", DROP COLUMN "follows_id",
--     ALTER COLUMN "signer_email" SET NOT NULL, ALTER COLUMN "consent_statement" SET NOT NULL,
--     ADD CONSTRAINT "proposal_contract_signatures_one_per_version" UNIQUE ("contract_version_id");
--   ALTER TABLE "proposal_status_history" DROP COLUMN "accepted_how", DROP COLUMN "accepted_on";
--   DROP TABLE "venue_contract_terms";
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_contract_terms" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id"),
  "terms" text,
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "venue_contract_terms_terms_check" CHECK ("terms" IS NULL OR (btrim("terms") <> '' AND char_length("terms") <= 20000)),
  CONSTRAINT "venue_contract_terms_revision_check" CHECK ("revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "proposal_contract_signatures"
  ADD COLUMN "given" varchar(10) NOT NULL DEFAULT 'link',
  ADD COLUMN "how" varchar(10),
  ADD COLUMN "signed_on" date,
  ADD COLUMN "recorded_by" uuid,
  ADD COLUMN "idempotency_key" uuid,
  ADD COLUMN "follows_id" uuid,
  ALTER COLUMN "signer_email" DROP NOT NULL,
  ALTER COLUMN "consent_statement" DROP NOT NULL,
  ADD CONSTRAINT "proposal_contract_signatures_given_check" CHECK ("given" IN ('link', 'recorded')),
  ADD CONSTRAINT "proposal_contract_signatures_how_check" CHECK ("how" IS NULL OR "how" IN ('paper', 'email', 'phone')),
  -- The client's own has their address and the words they agreed to; the venue's has the way, the day and who wrote it. Neither carries the other's.
  ADD CONSTRAINT "proposal_contract_signatures_kind_shape" CHECK (
    CASE WHEN "given" = 'recorded'
      THEN num_nonnulls("how", "signed_on", "recorded_by", "idempotency_key") = 4
        AND num_nonnulls("signer_email", "consent_statement", "user_agent", "share_token_id", "share_token_prefix") = 0
      ELSE num_nonnulls("signer_email", "consent_statement") = 2
        AND num_nonnulls("how", "signed_on", "recorded_by", "idempotency_key") = 0
    END),
  ADD CONSTRAINT "proposal_contract_signatures_signed_on_check" CHECK ("signed_on" IS NULL OR "signed_on" <= ("signed_at" AT TIME ZONE 'UTC')::date + 1),
  ADD CONSTRAINT "proposal_contract_signatures_one_press" UNIQUE ("venue_id", "idempotency_key"),
  ADD CONSTRAINT "proposal_contract_signatures_withdrawal_target" UNIQUE ("id", "contract_version_id", "venue_id", "given"),
  DROP CONSTRAINT "proposal_contract_signatures_one_per_version";
--> statement-breakpoint
-- An agreement has one first signature, and at most one after each that was taken back: together, one that stands.
CREATE UNIQUE INDEX "proposal_contract_signatures_first_of_version"
  ON "proposal_contract_signatures" ("contract_version_id") WHERE "follows_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_contract_signatures_one_after"
  ON "proposal_contract_signatures" ("follows_id") WHERE "follows_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "proposal_contract_signature_withdrawals" (
  "signature_id" uuid PRIMARY KEY NOT NULL,
  "contract_version_id" uuid NOT NULL,
  "venue_id" uuid NOT NULL,
  "given" varchar(10) NOT NULL DEFAULT 'recorded',
  "reason" varchar(20) NOT NULL,
  "note" varchar(500),
  "words_removed_at" timestamp with time zone,
  "recorded_by" uuid NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "idempotency_key" uuid NOT NULL,
  CONSTRAINT "proposal_contract_signature_withdrawals_signature_fk"
    FOREIGN KEY ("signature_id", "contract_version_id", "venue_id", "given")
    REFERENCES "proposal_contract_signatures"("id", "contract_version_id", "venue_id", "given"),
  CONSTRAINT "proposal_contract_signature_withdrawals_followed" UNIQUE ("signature_id", "contract_version_id"),
  CONSTRAINT "proposal_contract_signature_withdrawals_one_press" UNIQUE ("venue_id", "idempotency_key"),
  CONSTRAINT "proposal_contract_signature_withdrawals_given_check" CHECK ("given" = 'recorded'),
  CONSTRAINT "proposal_contract_signature_withdrawals_reason_check" CHECK ("reason" IN ('wrong_agreement', 'wrong_name', 'wrong_day', 'not_signed', 'other')),
  CONSTRAINT "proposal_contract_signature_withdrawals_note_check" CHECK ("note" <> ''),
  CONSTRAINT "proposal_contract_signature_withdrawals_other_check" CHECK ("reason" <> 'other' OR "note" IS NOT NULL OR "words_removed_at" IS NOT NULL),
  CONSTRAINT "proposal_contract_signature_withdrawals_words_check" CHECK ("words_removed_at" IS NULL OR "note" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "proposal_contract_signatures"
  ADD CONSTRAINT "proposal_contract_signatures_follows_fk"
  FOREIGN KEY ("follows_id", "contract_version_id")
  REFERENCES "proposal_contract_signature_withdrawals"("signature_id", "contract_version_id");
--> statement-breakpoint
CREATE TABLE "proposal_contract_signature_notes" (
  "signature_id" uuid PRIMARY KEY NOT NULL,
  "contract_version_id" uuid NOT NULL,
  "venue_id" uuid NOT NULL,
  "given" varchar(10) NOT NULL DEFAULT 'recorded',
  "note" varchar(500),
  "words_removed_at" timestamp with time zone,
  CONSTRAINT "proposal_contract_signature_notes_signature_fk"
    FOREIGN KEY ("signature_id", "contract_version_id", "venue_id", "given")
    REFERENCES "proposal_contract_signatures"("id", "contract_version_id", "venue_id", "given"),
  CONSTRAINT "proposal_contract_signature_notes_given_check" CHECK ("given" = 'recorded'),
  CONSTRAINT "proposal_contract_signature_notes_note_check" CHECK ("note" <> ''),
  -- A row is written for its words, and says so when they have been taken out.
  CONSTRAINT "proposal_contract_signature_notes_words_check" CHECK (num_nonnulls("note", "words_removed_at") = 1)
);
--> statement-breakpoint
CREATE FUNCTION "proposal_contract_signature_words_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  words CONSTANT text[] := ARRAY['note', 'words_removed_at'];
BEGIN
  -- An update that changes nothing changes nothing (a bulk erasure meets rows already done).
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  -- Only a row that still has words, and only to take them out.
  IF OLD."note" IS NOT NULL AND NEW."note" IS NULL AND NEW."words_removed_at" IS NOT NULL
    AND (to_jsonb(NEW) - words) = (to_jsonb(OLD) - words) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'What is written beside a recorded signature is never changed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "proposal_contract_signature_words_kept"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'What is written beside a recorded signature is never removed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_withdrawals_guard_update"
  BEFORE UPDATE ON "proposal_contract_signature_withdrawals"
  FOR EACH ROW EXECUTE FUNCTION "proposal_contract_signature_words_guard"();
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_withdrawals_no_delete"
  BEFORE DELETE ON "proposal_contract_signature_withdrawals"
  FOR EACH ROW EXECUTE FUNCTION "proposal_contract_signature_words_kept"();
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_withdrawals_no_truncate"
  BEFORE TRUNCATE ON "proposal_contract_signature_withdrawals"
  FOR EACH STATEMENT EXECUTE FUNCTION "proposal_contract_signature_words_kept"();
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_notes_guard_update"
  BEFORE UPDATE ON "proposal_contract_signature_notes"
  FOR EACH ROW EXECUTE FUNCTION "proposal_contract_signature_words_guard"();
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_notes_no_delete"
  BEFORE DELETE ON "proposal_contract_signature_notes"
  FOR EACH ROW EXECUTE FUNCTION "proposal_contract_signature_words_kept"();
--> statement-breakpoint
CREATE TRIGGER "proposal_contract_signature_notes_no_truncate"
  BEFORE TRUNCATE ON "proposal_contract_signature_notes"
  FOR EACH STATEMENT EXECUTE FUNCTION "proposal_contract_signature_words_kept"();
--> statement-breakpoint
ALTER TABLE "proposal_status_history"
  ADD COLUMN "accepted_how" varchar(10),
  ADD COLUMN "accepted_on" date,
  ADD CONSTRAINT "proposal_status_history_accepted_check" CHECK (
    num_nonnulls("accepted_how", "accepted_on") = 0
    OR ("to_status" = 'accepted' AND num_nonnulls("accepted_how", "accepted_on") = 2
      AND "accepted_how" IN ('phone', 'email', 'paper', 'in_person')
      AND "accepted_on" <= ("created_at" AT TIME ZONE 'UTC')::date + 1));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
