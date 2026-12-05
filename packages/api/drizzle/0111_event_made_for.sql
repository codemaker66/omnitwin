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
--     or writes events. This file's own share of that hold is the two scans,
--     timed on generated rows on a throwaway database (the times are in
--     docs/engineering/the-spine.md); the locks are pinned by
--     event-made-for-migration-postgres.test.ts. A release that also carries the
--     spine's links migration (*_event_spine_links) already holds events, in
--     ACCESS EXCLUSIVE, from that migration's own LOCK through its join's first
--     run, and this file adds its statements to that hold.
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

-- The five-second lock limit was for this file alone; anything after it in
-- the same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
