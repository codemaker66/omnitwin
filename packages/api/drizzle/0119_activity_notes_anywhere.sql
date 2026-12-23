-- A call or a note kept where it belongs (T-1023, 23 December 2026).
-- 0119 at journal idx 116, after 0118 (what an event was made for). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped.
--
-- "activities" holds what the venue's people write down: until now only on a
-- deal. This widens it, so that one record holds a call or a note on a
-- person, an organisation, an enquiry, a deal, an event or a booking, or on
-- several of them at once.
--
--   venue_id           whose note it is. Required.
--   contact_id, client_account_id, enquiry_id, event_id, booking_id
--                      what else a note can be on. Each is held to the note's
--                      own venue by its key. When that record is deleted the
--                      note loses the link, as a deal, a booking and a request
--                      do; the last link of all cannot be lost
--                      (activities_linked_check), so whatever deletes a record
--                      says first what becomes of a note that is on nothing
--                      else.
--   opportunity_id     the deal, as before, and now held to the note's venue
--                      too, by the pair of id and venue a deal has had since
--                      0117. Its rule stays its own: a deal's notes go with
--                      the deal. The key it had stands beside the new one,
--                      since dropping it would lock the deals against every
--                      reader and change nothing.
--   direction          who rang whom, on a call.
--   idempotency_key    the press that wrote it, so a second one finds it. It
--                      takes the shape supplier arrivals gave theirs.
--
-- What it does to the rows of today. Every one is on a deal, and every deal
-- names its venue, so each row is given its deal's venue and nothing else in
-- it changes: not its words, its kind, its writer or its time. Its direction
-- stays empty, because nobody recorded one. The one UPDATE below writes each
-- row once; nothing else rewrites the table, and no other table is changed.
--
-- The release before this one goes on serving until the new one is up, and it
-- writes a deal's note without a venue. The trigger at the end gives such a
-- row its deal's venue, so that note is kept rather than refused, and holds
-- to the deal's new key as today's rows do, whose venue was read from the same
-- deal. A row that is on no deal and names no venue is refused by the column.
--
-- Locks. The deploy applies every pending migration in ONE transaction
-- (drizzle-orm's migrator), so each lock is held until that whole batch
-- commits: SHARE ROW EXCLUSIVE on the seven tables the new keys point at
-- (they are read, and not written) and ACCESS EXCLUSIVE on activities. They
-- are taken here together, the people first and the notes last, before
-- anything is changed. The order does not rule out a deadlock, and no order
-- would: the API's writes do not all take these tables in one order (a new
-- Diary booking writes events and then bookings, a changed one bookings and
-- then events). A request already part-way through these tables in another
-- order when the release begins can hold one the statement waits for and then
-- ask for one it has taken: a guest's enquiry (enquiries, then contacts), a
-- new deal (events, then opportunities), a new Diary booking, and an erasure
-- or a step of the 24-month pass, which change the notes before some of the
-- rest. PostgreSQL ends that by stopping one of the two. If it stops the
-- request: an erasure, or a deal typed in by hand, is answered RETRY; a deal
-- made from an enquiry, or a booking, fails once; and a guest's enquiry is
-- kept with no person. If it stops the release, its transaction has changed
-- nothing, as when the lock limit below stops it: run the release again. Do
-- not release while an erasure or that pass is running.
-- The table is small (what staff typed on deals), so its one UPDATE, the
-- checks' scans and the indexes are short.
--
-- The five seconds below are for each lock, not for each statement: the one
-- LOCK TABLE over seven tables can wait that long for each of them, while
-- writes to those it already has wait behind it. A lock it cannot have in
-- that time fails the deploy, leaving the database as it was. The limit is
-- reset at the file's end.
--
-- This file is applied once, by the ledger. Run a second time it fails at its
-- first ADD COLUMN and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE "contacts", "bookings", "enquiries", "opportunities", "events", "client_accounts", "venues" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE "activities" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE "activities"
  ADD COLUMN "venue_id" uuid,
  ADD COLUMN "contact_id" uuid,
  ADD COLUMN "client_account_id" uuid,
  ADD COLUMN "enquiry_id" uuid,
  ADD COLUMN "event_id" uuid,
  ADD COLUMN "booking_id" uuid,
  ADD COLUMN "direction" varchar(3),
  ADD COLUMN "idempotency_key" uuid;
--> statement-breakpoint
UPDATE "activities" AS note
  SET "venue_id" = deal."venue_id"
  FROM "opportunities" AS deal
  WHERE deal."id" = note."opportunity_id";
--> statement-breakpoint
ALTER TABLE "activities"
  ALTER COLUMN "venue_id" SET NOT NULL,
  ALTER COLUMN "opportunity_id" DROP NOT NULL,
  ADD CONSTRAINT "activities_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "venues"("id"),
  ADD CONSTRAINT "activities_opportunity_venue_fk" FOREIGN KEY ("opportunity_id", "venue_id") REFERENCES "opportunities"("id", "venue_id") ON DELETE CASCADE,
  ADD CONSTRAINT "activities_contact_venue_fk" FOREIGN KEY ("contact_id", "venue_id") REFERENCES "contacts"("id", "venue_id") ON DELETE SET NULL ("contact_id"),
  ADD CONSTRAINT "activities_account_venue_fk" FOREIGN KEY ("client_account_id", "venue_id") REFERENCES "client_accounts"("id", "venue_id") ON DELETE SET NULL ("client_account_id"),
  ADD CONSTRAINT "activities_enquiry_venue_fk" FOREIGN KEY ("enquiry_id", "venue_id") REFERENCES "enquiries"("id", "venue_id") ON DELETE SET NULL ("enquiry_id"),
  ADD CONSTRAINT "activities_event_venue_fk" FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE SET NULL ("event_id"),
  ADD CONSTRAINT "activities_booking_venue_fk" FOREIGN KEY ("booking_id", "venue_id") REFERENCES "bookings"("id", "venue_id") ON DELETE SET NULL ("booking_id"),
  ADD CONSTRAINT "activities_linked_check" CHECK (num_nonnulls("opportunity_id", "contact_id", "client_account_id", "enquiry_id", "event_id", "booking_id") > 0),
  ADD CONSTRAINT "activities_direction_check" CHECK ("direction" IS NULL OR ("type" = 'call' AND "direction" IN ('in', 'out')));
--> statement-breakpoint
-- Each read is the notes on one thing, newest first; a person's asks through
-- several of these at once. Each index also finds the notes on a record that
-- is being deleted. The deals' own index stands as it was.
CREATE INDEX "activities_contact_created_idx" ON "activities" ("contact_id", "created_at") WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_account_created_idx" ON "activities" ("client_account_id", "created_at") WHERE "client_account_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_enquiry_created_idx" ON "activities" ("enquiry_id", "created_at") WHERE "enquiry_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_event_created_idx" ON "activities" ("event_id", "created_at") WHERE "event_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_booking_created_idx" ON "activities" ("booking_id", "created_at") WHERE "booking_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "activities_idempotency_idx" ON "activities" ("venue_id", "idempotency_key");
--> statement-breakpoint
-- A deal's note sent without its venue takes the deal's. A venue that is sent
-- is never changed here: the API names the deal's own.
CREATE FUNCTION "activities_venue_of_deal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  SELECT deal."venue_id" INTO NEW."venue_id" FROM "opportunities" AS deal WHERE deal."id" = NEW."opportunity_id";
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "activities_venue_of_deal"
BEFORE INSERT ON "activities"
FOR EACH ROW
WHEN (NEW."venue_id" IS NULL AND NEW."opportunity_id" IS NOT NULL)
EXECUTE FUNCTION "activities_venue_of_deal"();
--> statement-breakpoint
-- The five-second limit was for this file alone.
SET LOCAL lock_timeout TO DEFAULT;
