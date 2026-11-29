-- ---------------------------------------------------------------------------
-- 0111 — what an event was made for (the spine)
--
-- The spine's live writers make an event for an enquiry or a deal and name it,
-- and its client, from that record, as the join of old records does
-- (*_event_spine_links). The join keeps its record of what it made in
-- event_link_joins; a writer's record is kept on the event itself, so the rules
-- that follow a copied name (a person's erasure, the 24-month pass, an edit of
-- an enquiry's name) find a writer's event as they find the join's:
--
--   events.made_for_kind  'enquiry', 'opportunity' or 'proposal';
--   events.made_for_id    that record's id.
--
-- Both are NULL unless a live writer made the event for a record, and are
-- written in the INSERT that makes it (createEventFor). Ids only, no text, and
-- no key on made_for_id: the record must outlive an enquiry that is removed,
-- as the join's own record does. A CHECK keeps them null together and the kind
-- one of the three; a partial index finds the events made for given records.
-- Nothing is backfilled: no live writer has made an event before this
-- migration is applied, since the release applies it before it deploys them.
--
-- It also indexes the undeleted quotes by their enquiry (quotes_enquiry_idx).
-- The join of old records tests every enquiry it decides for being worked,
-- and one test is an undeleted quote of the enquiry; with no index that read
-- scans every quote, every round, every night.
--
-- Locks. A release applies every pending migration of a deploy in one
-- transaction, on either of its two paths: Railway's pre-deploy command
-- (scripts/migrate-before-deploy.ts) calls drizzle-orm's pg migrate() once, and
-- the deploy workflow's second pass runs `drizzle-kit migrate`, which loads the
-- same migrator (drizzle-orm/node-postgres/migrator). migrate() wraps every
-- pending migration in one session.transaction, so every lock below is held
-- until the end of that whole run, not only of this file:
--   events: ACCESS EXCLUSIVE, taken alone by the file's second statement, the
--     LOCK (the first only sets the 5 s lock limit; a table that cannot be had
--     in time fails the release cleanly, and nothing changes). Every later
--     statement asks for no more than it holds: ADD COLUMN (ACCESS EXCLUSIVE),
--     ADD CONSTRAINT ... NOT VALID (ACCESS EXCLUSIVE; no scan), VALIDATE
--     CONSTRAINT (SHARE UPDATE EXCLUSIVE; one scan of the table), CREATE INDEX
--     (SHARE; one scan of the table). Taking the CHECK NOT VALID and validating
--     it here shortens nothing: the scan runs under the ACCESS EXCLUSIVE already
--     held. From the LOCK to the end of the migrate run no other session reads
--     or writes events. This file's own share of that hold is the two scans of
--     events, then the LOCK on quotes and its index's scan (below), timed on
--     generated rows on a throwaway database (the times are in
--     docs/engineering/the-spine.md); the locks are pinned by
--     event-made-for-migration-postgres.test.ts. A release that also carries the
--     spine's links migration (*_event_spine_links) already holds events, in
--     ACCESS EXCLUSIVE, from that migration's own LOCK through its join's first
--     run, and this file adds its statements to that hold.
--   quotes: SHARE, taken by a second LOCK, under the same 5 s limit, after
--     every statement on events and just before CREATE INDEX on quotes, which
--     asks for SHARE too and scans the table once. Events first, then quotes,
--     is the order in which the live writers that touch both take them. A
--     quote priced for an enquiry gives the enquiry its event before the quote
--     is written. An erasure reads and locks the events it rewrites before it
--     deletes an enquiry, whose quotes then lose their link. So the release
--     never holds quotes while waiting for a writer that waits for quotes.
--     SHARE lets every read of quotes go on. It stops every write to quotes
--     from that LOCK to the end of the migrate run: a new quote, an edit, a
--     status move, a delete, and the key actions that clear a quote's
--     enquiry, deal, proposal or room when one is deleted. A write already in
--     progress holds the LOCK back, for up to the 5 s limit, and later writes
--     wait behind it. Once taken, the hold lasts for the index's build and the
--     rest of the run, not for the work on events before it. Timed as for
--     events, from this LOCK to the file's last statement: 13 ms on 20,000
--     quotes, 215 ms on 500,000, nearly all of it the index's build. The hold
--     on events lasts through the index on quotes too.
--   No other table is locked, and no row is written.
-- Re-running the file changes nothing: every step skips what is in place.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE "events" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "made_for_kind" varchar(20);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "made_for_id" uuid;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'events_made_for_check' AND conrelid = '"events"'::regclass) THEN
    ALTER TABLE "events" ADD CONSTRAINT "events_made_for_check"
      CHECK (("made_for_kind" IS NULL) = ("made_for_id" IS NULL)
        AND ("made_for_kind" IS NULL OR "made_for_kind" IN ('enquiry', 'opportunity', 'proposal'))) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "events" VALIDATE CONSTRAINT "events_made_for_check";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_made_for_idx" ON "events" ("made_for_id") WHERE "made_for_id" IS NOT NULL;
--> statement-breakpoint
LOCK TABLE "quotes" IN SHARE MODE;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quotes_enquiry_idx" ON "quotes" ("enquiry_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- The five-second lock limit was for this file alone; anything after it in
-- the same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
