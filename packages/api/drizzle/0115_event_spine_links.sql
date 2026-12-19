-- ---------------------------------------------------------------------------
-- 0115 — the links (the spine, stage 1)
--
-- A booking already belongs to its event (0090). From this file a proposal,
-- a deal (opportunities) and an enquiry can each point at their event the
-- same way, so the event is the one place a client's occasion is found. The
-- join itself is never a guess: nothing is matched by name, email, title or
-- date.
--
-- In order, in one transaction (the migrator runs the file as one; a lock
-- that cannot be had within five seconds fails it and nothing changes):
--
--   0. venues and users are locked (SHARE ROW EXCLUSIVE), then proposals,
--      enquiries, opportunities, events and client_accounts (ACCESS
--      EXCLUSIVE) in the writers' order, before anything else.
--   1. opportunities gains the key (id, venue_id), as proposals and enquiries
--      already have, for later keys that pin a row to a deal's venue.
--   2. An event's client account must be its own venue's. The file stops,
--      naming the rule, if any event names another venue's account; then the
--      single-column key is replaced by events_client_account_venue_fk to
--      client_accounts (id, venue_id), which still empties only the account
--      when the account is removed.
--   3. enquiries, opportunities and proposals gain event_id, pinned to the
--      event's venue by (event_id, venue_id) and ON DELETE RESTRICT (events
--      are soft-deleted; no code deletes an event row), each with a partial
--      index. An event has at most one open deal (not lost or archived, not
--      deleted).
--   4. A link may be moved but never emptied: a trigger refuses setting
--      event_id back to null, except inside the undo, which says so with the
--      setting venviewer.undo_event_links = 'on' for its own transaction.
--   5. Two tables: event_link_joins, the record of every join made for a
--      record (so it can be undone), and event_link_reviews, the list of
--      joins a person should check, one open question per record and reason.
--   6. October's two kinds of question (event_binding_reviews, 0090:
--      enquiry_events_differ, possibly_same_event) are copied into the new
--      list, so there is one list. Its third kind of row, event_status_derived,
--      is a note of a status 0090 changed, not a question: it is not copied and
--      stays where it is. The text is not copied: it holds event names and
--      booking titles. Each copy carries a fixed sentence for its reason and
--      the id of the row it came from, through which the old text can still be
--      read.
--   7. spine_join_old_records(), the repeatable join of old records, and one
--      call of it, which joins only when it has at most 250 records to consider
--      and at most 1,000 quotes to read (release_quotes_at_most, in the
--      function; below), and otherwise leaves the first join to the nightly's
--      run. The join: a proposal, a deal or an enquiry with no event joins the
--      one event a path reaches, goes on the list when paths disagree, gets an
--      event of its own when it must have one and nothing reaches any, or is
--      left or waits (the rules for each kind stand above the function). The
--      nightly Event rules workflow, and a run by hand asked to join, call it
--      again.
--   8. spine_undo_joins(), the join's undo, read from its own record: an
--      operator's tool, run by hand. This file never calls it.
--
-- Re-running the file adds nothing to the schema: every step skips what is
-- already in place, and a review row is copied once. Its call of the join
-- runs as any later run of the join does (Rounds, below), or, over either of
-- its two bounds (the records to consider, the quotes to read), leaves it
-- all to the nightly again.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint

-- 0. The tables, in the writers' order ----------------------------------------
-- On tables that existed before this migration, every lock stronger than ROW
-- EXCLUSIVE is taken by these two statements, and no later statement takes a
-- new one: what a later statement takes on such a table is ROW EXCLUSIVE or
-- weaker, or, on one of these seven, no stronger than what it holds here, so
-- it shuts out nothing these two did not already.
--
-- venues and users first, in SHARE ROW EXCLUSIVE, the mode the keys of the
-- two new tables (step 5) take on them. A writer such as an inventory
-- decision updates its venue's row and then reads events; had the release
-- held the five tables below and then waited for venues, it and such a writer
-- could wait for each other. Taken first, venues makes the release wait for
-- that writer while it holds nothing. Nothing was found that touches any of
-- the five and then writes a row of venues or users, which would meet this
-- order the other way round. Then the five the steps lock outright (ACCESS
-- EXCLUSIVE), in one statement in the writers' order: a proposal, its
-- enquiry, the deal, the event, then the client account. Left to the steps,
-- they would be taken deals first and proposals last, against that order,
-- while a proposal sent during the release holds the proposal and then writes
-- its enquiry: the two could wait for each other. With the lock limit set
-- above, a table that cannot be had within five seconds fails the release
-- cleanly, and nothing changes. The order does not rule out a deadlock. The
-- statement takes the five one after another, and waits at each for every
-- request that holds or is reading a row of it; a request already part-way
-- through these tables in another order when the release begins (a hold
-- bound through its enquiry goes enquiries, events, opportunities,
-- proposals) can hold one the statement waits for and then ask for one it
-- has taken. PostgreSQL ends that by stopping one of the two. If it stops
-- the request, that request fails once. If it stops the release, its
-- transaction has changed nothing, as when the lock limit stops it: run the
-- release again (the engineering note says how to tell).
--
-- Later statements lock existing tables no more strongly, each to the end of
-- the transaction:
--   the five: the modes their steps' keys, indexes, triggers and writes take
--     (SHARE, SHARE ROW EXCLUSIVE, ROW EXCLUSIVE, ROW SHARE, ACCESS SHARE),
--     and ACCESS EXCLUSIVE again in the statements that add a column or a
--     unique key, drop a key, or drop a trigger that is there, all under the
--     ACCESS EXCLUSIVE held here;
--   venues, users: SHARE ROW EXCLUSIVE again, and ACCESS SHARE, by step 5
--     (the new tables' keys to them);
--   venues: ROW SHARE by steps 6 and 7 (the key checks of their inserts);
--   event_binding_reviews: ACCESS SHARE by step 6 (the copy reads it);
--   bookings, event_configuration_links, proposal_contract_versions, quotes:
--     ACCESS SHARE by step 7 (the join reads them);
--   proposal_deposit_requests: up to ROW EXCLUSIVE by step 7 (the join reads
--     them, and a request takes its proposal's event);
--   event_phases: ROW EXCLUSIVE by step 7 (the phases of the events it makes).
-- Outside the seven, these modes conflict only with DDL and explicit table
-- locks, never with a reader or a writer of rows.
LOCK TABLE "venues", "users" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE "proposals", "enquiries", "opportunities", "events", "client_accounts" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint

-- 1. A deal's own (id, venue_id) key ------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'opportunities_id_venue_unique' AND conrelid = '"opportunities"'::regclass) THEN
    ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_id_venue_unique" UNIQUE ("id", "venue_id");
  END IF;
END $$;
--> statement-breakpoint

-- 2. An event's client account is its own venue's ------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "events" e
    JOIN "client_accounts" a ON a."id" = e."client_account_id"
    WHERE a."venue_id" <> e."venue_id"
  ) THEN
    RAISE EXCEPTION 'event_spine_links: an event names a client account of another venue';
  END IF;
END $$;
--> statement-breakpoint
-- The single-column key's name was given by PostgreSQL or Drizzle, so it is
-- looked up rather than named; the venue-pinned key, once present, is kept.
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT c."conname"
    FROM pg_constraint c
    WHERE c."conrelid" = '"events"'::regclass
      AND c."contype" = 'f'
      AND c."confrelid" = '"client_accounts"'::regclass
      AND c."conname" <> 'events_client_account_venue_fk'
  LOOP
    EXECUTE format('ALTER TABLE "events" DROP CONSTRAINT %I', fk."conname");
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'events_client_account_venue_fk' AND conrelid = '"events"'::regclass) THEN
    ALTER TABLE "events" ADD CONSTRAINT "events_client_account_venue_fk"
      FOREIGN KEY ("client_account_id", "venue_id") REFERENCES "client_accounts"("id", "venue_id")
      ON DELETE SET NULL ("client_account_id");
  END IF;
END $$;
--> statement-breakpoint

-- 3. The links ---------------------------------------------------------------
ALTER TABLE "enquiries" ADD COLUMN IF NOT EXISTS "event_id" uuid;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "event_id" uuid;
--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "event_id" uuid;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'enquiries_event_venue_fk' AND conrelid = '"enquiries"'::regclass) THEN
    ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_event_venue_fk"
      FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'opportunities_event_venue_fk' AND conrelid = '"opportunities"'::regclass) THEN
    ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_event_venue_fk"
      FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname = 'proposals_event_venue_fk' AND conrelid = '"proposals"'::regclass) THEN
    ALTER TABLE "proposals" ADD CONSTRAINT "proposals_event_venue_fk"
      FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE RESTRICT;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "enquiries_event_idx" ON "enquiries" ("event_id") WHERE "event_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_event_idx" ON "opportunities" ("event_id") WHERE "event_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proposals_event_idx" ON "proposals" ("event_id") WHERE "event_id" IS NOT NULL;
--> statement-breakpoint
-- One open deal per event; a lost or archived one may stand beside it.
CREATE UNIQUE INDEX IF NOT EXISTS "opportunities_one_open_per_event" ON "opportunities" ("event_id")
  WHERE "event_id" IS NOT NULL AND "deleted_at" IS NULL AND "stage" NOT IN ('lost', 'archived');
--> statement-breakpoint

-- 4. A link is moved, never emptied --------------------------------------------
CREATE OR REPLACE FUNCTION "event_link_is_kept"() RETURNS trigger
  LANGUAGE plpgsql
  AS $kept$
BEGIN
  IF OLD."event_id" IS NOT NULL AND NEW."event_id" IS NULL
    AND current_setting('venviewer.undo_event_links', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'An event link cannot be removed, only moved (%)', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$kept$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "enquiries_event_link_kept" ON "enquiries";
--> statement-breakpoint
CREATE TRIGGER "enquiries_event_link_kept"
  BEFORE UPDATE OF "event_id" ON "enquiries"
  FOR EACH ROW EXECUTE FUNCTION "event_link_is_kept"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "opportunities_event_link_kept" ON "opportunities";
--> statement-breakpoint
CREATE TRIGGER "opportunities_event_link_kept"
  BEFORE UPDATE OF "event_id" ON "opportunities"
  FOR EACH ROW EXECUTE FUNCTION "event_link_is_kept"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "proposals_event_link_kept" ON "proposals";
--> statement-breakpoint
CREATE TRIGGER "proposals_event_link_kept"
  BEFORE UPDATE OF "event_id" ON "proposals"
  FOR EACH ROW EXECUTE FUNCTION "event_link_is_kept"();
--> statement-breakpoint

-- 5. The record of joins, and the list of joins to check -----------------------
-- event_id has no key: the record must outlive an event the undo removes.
CREATE TABLE IF NOT EXISTS "event_link_joins" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "subject_kind" varchar(20) NOT NULL,
  "subject_id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "path" varchar(20) NOT NULL,
  "event_made" boolean NOT NULL DEFAULT false,
  "joined_at" timestamp with time zone NOT NULL DEFAULT now(),
  "undone_at" timestamp with time zone,
  CONSTRAINT "event_link_joins_subject_kind_check"
    CHECK ("subject_kind" IN ('enquiry', 'opportunity', 'proposal', 'deposit_request')),
  CONSTRAINT "event_link_joins_path_check"
    CHECK ("path" IN ('enquiry_bookings', 'plan_link', 'enquiry', 'deal', 'proposal', 'deposit_request', 'new_event'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_link_joins_open_unique"
  ON "event_link_joins" ("subject_kind", "subject_id") WHERE "undone_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_link_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "subject_kind" varchar(20) NOT NULL,
  "subject_id" uuid NOT NULL,
  "reason" varchar(40) NOT NULL,
  "candidate_event_ids" uuid[] NOT NULL DEFAULT '{}',
  "detail" text NOT NULL,
  "binding_review_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "resolution" varchar(20),
  "resolved_event_id" uuid,
  CONSTRAINT "event_link_reviews_subject_kind_check"
    CHECK ("subject_kind" IN ('enquiry', 'opportunity', 'proposal', 'booking', 'event')),
  CONSTRAINT "event_link_reviews_reason_check"
    CHECK ("reason" IN ('reaches_many_events', 'paths_disagree', 'second_open_deal',
      'enquiry_events_differ', 'possibly_same_event')),
  CONSTRAINT "event_link_reviews_resolution_check"
    CHECK ("resolution" IS NULL OR "resolution" IN ('joined', 'own_event', 'merged', 'kept_apart', 'noted')),
  CONSTRAINT "event_link_reviews_resolution_whole"
    CHECK (("resolved_at" IS NULL) = ("resolution" IS NULL))
);
--> statement-breakpoint
-- One open question per record and reason; copies of October's rows stand apart.
CREATE UNIQUE INDEX IF NOT EXISTS "event_link_reviews_open_unique"
  ON "event_link_reviews" ("subject_kind", "subject_id", "reason")
  WHERE "resolved_at" IS NULL AND "binding_review_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_link_reviews_binding_review_unique"
  ON "event_link_reviews" ("binding_review_id") WHERE "binding_review_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_link_reviews_venue_open_idx"
  ON "event_link_reviews" ("venue_id", "created_at") WHERE "resolved_at" IS NULL;
--> statement-breakpoint

-- 6. October's questions, without their text ----------------------------------
-- Only its two kinds of question; its notes of a derived status stay in
-- event_binding_reviews.
INSERT INTO "event_link_reviews"
  ("venue_id", "subject_kind", "subject_id", "reason", "candidate_event_ids", "detail", "binding_review_id", "created_at")
SELECT
  r."venue_id",
  CASE WHEN r."booking_id" IS NOT NULL THEN 'booking' ELSE 'event' END,
  coalesce(r."booking_id", r."event_id"),
  r."reason",
  ARRAY[r."event_id"],
  CASE r."reason"
    WHEN 'enquiry_events_differ' THEN
      'Carried over from October''s list: this booking''s enquiry had bookings in more than one event.'
    ELSE
      'Carried over from October''s list: this booking was given a new event while a booking of the same title, near the same time, is in another event.'
  END,
  r."id",
  r."created_at"
FROM "event_binding_reviews" r
WHERE r."reason" IN ('enquiry_events_differ', 'possibly_same_event')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 7. The join of old records -------------------------------------------------
-- The one repeatable step that joins proposals, deals and enquiries made
-- before the links to their events: by the paths below, and by no match of
-- a name, an email, a title or a date. It alone adds rows to
-- event_link_joins (the undo stamps them undone). It runs below, and again
-- every night and when a run by hand asks for it, beside live writers. It
-- returns what it joined, made and listed, and deals_skipped: the deals it
-- went on to write or list but left, a row they need being held by a writer
-- or changed while it read them (not listed: a later run decides them
-- again). It is written to be run again: a run takes up what the one before
-- left (records that needed more than the ten rounds one run makes: Rounds,
-- below), and the suite's first case runs it twice over its rows, the second
-- run changing nothing.
--
-- Locks. It takes no table lock, and every row lock it asks for is SKIP
-- LOCKED, so it never waits for one of those: each record is decided first
-- on a plain read; nothing is locked for a record
-- that will be neither joined nor listed; for one that will be, its rows are
-- locked in the writers' order (a proposal, then its enquiry, its deal and
-- its deposit request; a deal's enquiry, then the deal), and the record is
-- decided again under those locks before it is acted on. A row the join will
-- write is locked FOR NO KEY UPDATE SKIP LOCKED and re-checked to still hold
-- what was read. An event it makes is given values copied from rows (a name,
-- a title, an occasion, a fixture source), each read under a lock the join
-- holds: one read with the loop's rows is part of its row's re-check; any
-- other is read again under the locks. A row it only reads such a value from
-- (the enquiry of a deal or a proposal when the event is not made for that
-- enquiry, the deal of a proposal when it is of the proposal's venue) is
-- taken FOR SHARE SKIP LOCKED, which a writer changing that row conflicts
-- with: a row being changed is skipped, and a change begun after it waits for
-- the run to commit. So is, with its event still as read, the enquiry of the
-- record's venue that a deal or a proposal it will join or list was decided
-- from, so no writer moves that enquiry's link while the record is decided
-- from it. An event it joins
-- is taken FOR KEY SHARE SKIP LOCKED and must still be live: the lock every
-- key to an event takes anyway, which no writer's FOR NO KEY UPDATE waits
-- for. A row it cannot have at once, or that changed, is left to the next
-- run. Every lock it takes is held until the run commits.
--
-- Two places are known where it can wait on another transaction. The first
-- is a deal's update meeting an open deal a writer has put on the same event
-- and not yet committed (the one-open-deal index). That wait is bounded at
-- 100 ms, below
-- the server's deadlock_timeout: a writer that then took the event FOR UPDATE
-- would wait for the join's key share while the join waited for it. When the
-- writer commits within the bound the deal is listed; otherwise the deal is
-- left to the next run, which lists it. The second: its foreign keys take key
-- shares on the venue rows they name; only a venue row held FOR UPDATE would
-- make those wait, for as long as the session's own lock_timeout allows.
--
-- A live event is an events row with deleted_at IS NULL at the record's own
-- venue. Listed is an open question of the join's own (resolved_at IS NULL,
-- binding_review_id IS NULL). A listed record is never touched; a deal or a
-- proposal whose enquiry is listed, and a proposal whose open deal has no
-- event, wait with it. A question's detail holds counts and kinds, never a
-- name.
--
-- What a proposal with no event reaches is one rule, written once
-- (proposals_reach, below): a live event through its deal's event, through
-- its deposit request in force, or through its floor plan when the plan is
-- linked to exactly one; a plan linked to several reaches them all, but only
-- for a proposal that must have an event. It is read for an enquiry's
-- proposals (by enquiry_id) and for a deal's (by opportunity_id) before an
-- event is made for either, and none is made when it then reaches an
-- existing event. Read for an enquiry, the deal path counts the enquiry's
-- own deals only: a proposal of it under another enquiry's deal, or under a
-- deal with no enquiry, is a proposal under another's deal, and that deal's
-- event is read apart (other_deals).
--
-- Rounds. Steps 1 to 3 run in rounds, at most ten (what needs more is
-- finished by a later run). The rounds are the whole run's, over every
-- venue: which kind of round comes next turns on whether anything joined
-- anywhere in the database. Rounds only join and list until one joins
-- nothing anywhere; the next may also make events. When a round that may make
-- joins and makes nothing (a listing does not count) while something waits on
-- another's deal (below), a last round follows. It still waits for such a
-- deal when the deal is not listed and its enquiry is in a live event, or
-- may become an event, has none, is not listed, and is open or has an
-- undeleted proposal with no event under another's deal. That test stands
-- for "this enquiry can still get an event in the run": an open one can be
-- made, a closed one can follow such a proposal once the proposal is
-- joined. It is read afresh for each record as the round comes to it, from
-- the rows as they then stand, so it reads what the round has done so far.
-- Two effects of that have been found, and are pinned (Order and age,
-- below). An enquiry the round has listed is no longer waited for, and
-- step 1 lists as it reads, oldest first: (4). And a closed enquiry whose
-- one such proposal the round has just joined reads as one that can get no
-- event, though the next round's step 1 joins it: (7). When a last round
-- too joins and makes nothing, a cycle round follows. It waits for such a
-- deal only when the deal's enquiry is in a live event by then, reading
-- what it has itself made. As each step comes to a waiting record, oldest
-- first, it makes an event for the record's enquiry (step 1 for an open
-- enquiry, step 2 through its open deal, step 3 through a proposal of it
-- that must have an event) unless a deal that enquiry waits on has its own
-- enquiry in an event by then: that one waits, and joins there, where it
-- can, in the rounds after. A cycle round is what settles a ring of
-- enquiries that wait on each other's deals where a last round leaves it
-- waiting, and (4) in the order that ends with two events. After a round
-- that joined or made anything, rounds only join again, so an enquiry
-- whose deals or proposals were joined in one round is read again, with
-- all of them, by step 1 of the next round, or of the next run. The rounds
-- are written so that no event is made while something of the record's
-- could still join an existing event. They do not hold that for every
-- shape. In three places found so far an event is made though something
-- of the record's would have joined an event later in the run, each
-- pinned: in a cycle round, for what still waits on another's deal (the
-- rings, and (4)); in step 2 of a last round or a cycle round, which
-- decides each open deal of an enquiry by that deal's own proposals and
-- leaves the enquiry's other deals out (5); and in the second pass of step
-- 3 in a last round (7). A record a run leaves waiting on another's deal
-- (its ten rounds ended, or a writer held a row) is read again by the next
-- run; what waits with a listed record (above) waits for a person.
--
-- Order and age. Three things hold for every shape, for a run alone.
-- First, what a run leaves is a fixed function of what the database holds
-- when it starts (the records of every venue, their created_at and id, and
-- what earlier runs settled), not of the order rows happen to be read in:
-- each of the three loops reads oldest first, by created_at and then id.
-- Second, a run completes no disagreeing link (A proposal and its deal,
-- below). Third, once runs change nothing more, every proposal, deal and
-- enquiry with no event that the rules owe one is listed, or waits with a
-- listed record (a proposal under an open deal that is itself listed or
-- whose enquiry is listed; a deal or a proposal whose enquiry is listed).
-- Before that a record can wait with nothing listed: a run ends at ten
-- rounds.
-- What backs them: the first two are read from the function's text (the
-- loops' ORDER BY; the guards before each write of a deal's or a
-- proposal's link); the third is checked, not proved. The migration's
-- suite checks the second and the third on every row of these cases: the
-- reach groups written whole, reversed in time and in two parts; the rings
-- and the ring cuts; the records written after the first runs; and (4) to
-- (7) below. Its other cases assert their own links and lists. It checks
-- all three on a seeded sample: 29 shapes from fixed seeds, each with what
-- a later night brings, written three times into one database and settled
-- together. Twenty of the seeds are the first twenty; nine were picked
-- from the first three hundred so that the checks fire (their shapes meet
-- one of the two guards, or left records unaccounted for with the cycle
-- round taken out). The three copies of a sample shape end the same: they
-- differ in their ids, and no two records of a sample shape are of one
-- age, so no id breaks a tie (where two records are of one age the smaller
-- id goes first, and copies with other ids can end otherwise). A larger
-- sample was run once, outside the suite.
--
-- Ages are part of what a run is a function of: each loop reads oldest
-- first, so where two records compete the older is decided first, and the
-- same records with other ages can end otherwise. These are the shapes
-- found so far whose outcome turns on an age (1 to 6), and one in which an
-- event is made that one more round would have spared (7), each with how
-- the suite pins it. It is the list of what has been found and pinned, not
-- a proof that there are no others.
-- (1) Two open deals for one event: the older joins it and the other is
--     listed. Pinned in both orders.
-- (2) Two enquiries that wait on each other's deal, pinned in both orders
--     for each of five kinds of pair. Where the rules owe an event to one
--     of them, or to a deal or a proposal of theirs, the one a cycle round
--     comes to first (of two open enquiries, the older) is made an event
--     and the other joins it; where they owe nothing (closed enquiries,
--     lost deals, declined proposals), none is made.
-- (3) A ring of three or more, or an enquiry that waits on a ring: which
--     enquiries are made events, how many (from a ring of four, or with an
--     enquiry waiting on the ring) and what is listed turn on the records'
--     ages. Pinned in every order of the enquiries' ages (a deal and its
--     proposals take their enquiry's place in the order), two rings of
--     which one waits on the other's deals among them: their twenty-four
--     orders end in four ways.
-- (4) An enquiry R waits on the deal of an enquiry Q, which waits on the
--     deal of an enquiry M that a last round lists (no ring). Q read after M
--     is listed: Q is made an event in that round, and R joins it. Q read
--     before: Q and R still wait when the round ends, and when it joined
--     nothing anywhere a cycle round follows and makes the older of the two
--     an event first: Q, and R joins it; or R, and then Q as well, and R's
--     proposal, under a deal in another event than its enquiry's, is listed.
--     Pinned in the six orders of the three enquiries' ages (their deals
--     and proposals are written in one order).
-- (5) A closed enquiry's two open deals waited for it until a last round,
--     and a proposal of one deal's own reaches a live event. That deal the
--     older: it joins the live event, and an event is then made for the
--     enquiry through the other deal; the two deals sit in two events and
--     nothing is listed. The other the older: the event is made through it,
--     and the first follows the enquiry there and is listed as a second open
--     deal. Pinned in both orders.
-- (6) An event made for an enquiry through one of its deals takes that
--     deal's occasion when the enquiry names none: in step 2 the first of
--     its open deals, oldest first, that an event is made through; in step
--     3 the deal of the first of its proposals, oldest first, that one is
--     made through. (An event step 1 makes takes the enquiry's own
--     occasion, or none.) Pinned in both orders of two open deals and of
--     two proposals.
-- (7) An enquiry R waits on the deal of a closed enquiry C, which waits on
--     the deal of an enquiry W, which waits on a deal that can get no event
--     (no ring). The last round makes W an event; W's deal follows it, and
--     the first pass of step 3 joins C's proposal there. The second pass
--     then reads C as an enquiry that can get no event (Rounds, above) and
--     makes R an event through R's proposal. The next round joins C to W's
--     event, and C's deal, which would follow C there beside R's proposal
--     in R's event, is listed. With C open, R waits that round out and all
--     of them join W's event: one event, nothing listed. Pinned in the six
--     orders of the three enquiries' ages, which end alike (their deals and
--     proposals are written in one order), and once with C open.
-- A run is a function of the whole database, not of a venue. The rounds are
-- the whole run's, so which kind of round comes next turns on whether
-- anything joined anywhere, and what one venue's records end as can turn
-- on what another venue's records do in the same run. Pinned for (4), in
-- the one order that ends with two events alone (R, then Q, then M):
-- beside another venue's record that joins or is made in that last round a
-- join round follows, not a cycle round, and it ends with one event;
-- beside one that is only listed in that round it ends as alone. Each is
-- written with the neighbour's records all older and all younger, and
-- each neighbour ends as it ends alone; that order is also written beside
-- the order R, M, Q. Over those rows the case counts the links, deposit
-- requests, join records, questions and questions' candidates of one
-- venue that name a row of another: none. No other family is written in
-- such contrasting company: every other row is pinned as it ends in the
-- company of its own case.
-- And the same records written in two parts with a run between can end
-- otherwise than written at once: where that run settled a record
-- otherwise, and in a ring, where it gave one or more members an event
-- before the ring closed, which the others then join where they can.
--
-- A proposal and its deal. The count reads as a disagreeing link an
-- undeleted proposal and its undeleted deal, of one venue, on two events
-- (and a deposit request in force on another event than its proposal). A
-- run alone completes none. A proposal joins its deal's live event, is
-- listed where another path disagrees, or waits with its listed enquiry. A
-- deal that would join an event, or be given a new one, while an undeleted
-- proposal under it is already in another event is listed instead (step 2),
-- and so is a proposal that would be joined, or given an event, while its
-- undeleted deal's link names an event that has been deleted (step 3). A
-- deposit request in force with no event takes its proposal's in the step
-- that joins the proposal or gives it an event (one whose proposal already
-- has an event, or is deleted, is given none), and a proposal whose request
-- names another event, or a deleted one, is listed. This holds for a run
-- alone: no lock is taken on a deal's proposals (a proposal is never locked
-- after its deal), so beside writers the count remains the check.
--
-- Enquiries. Step 1 joins an enquiry to the one live event its bookings,
-- deals and proposals sit in, or lists it when they sit in several, or when
-- its floor plan, or a proposal of it with no event, reaches another. With
-- none, it joins the one live event its floor plan and its proposals with
-- no event reach, or lists it when they reach several. With none of those
-- either, it joins the one live event the deals of its proposals under
-- another's deal are in, or lists it when they are in several; while one
-- of those deals has no event yet and is still waited for (Rounds, above),
-- it waits. Step 1 runs first in each round, over the enquiries that may
-- become an event and have none, so one whose deal or proposal was joined
-- in a round is joined there, or listed, by the next round; or by the next
-- run, when that round was the run's tenth or a writer held one of its
-- rows.
-- Before step 1, 2 or 3 makes an event for an enquiry it reads what of the
-- enquiry's own reaches a live event (held dates, deals and proposals in
-- one, floor plan, what its proposals with no event reach, and the deals
-- of its proposals under another's deal), and makes one when it reads
-- none; step 3 makes in its second pass, after its first has joined the
-- proposals that join an existing event. It reads the rows as they stand
-- at that moment, and step 2 leaves the enquiry's other deals out of what
-- it reads. (5) and (7) of Order and age are the shapes found in which an
-- event is so made beside a deal of the enquiry's that has just joined a
-- live event, or beside a deal it waits on that a later round joins.
--
-- Deals. Step 2 joins a deal to its enquiry's live event. With none, an open
-- deal waits for its enquiry when the enquiry may become an event, has none,
-- and something of the enquiry's own other than its deals reaches one (or the
-- deals of its proposals under another's deal are in one, or one of those has
-- no event yet and is still waited for); otherwise it joins the one live
-- event its own proposals with no event reach, or is listed when they reach
-- several, and when they reach none an event is made for it (for its enquiry
-- too, when that may become one and has none). An open deal is listed, not
-- joined, where an open deal already is. A closed deal whose enquiry has no
-- live event is left, whatever its proposals reach. A deal that would join
-- an event, or be given one, is listed instead (paths_disagree) while an
-- undeleted proposal under it, of its venue, is already in another event.
--
-- Proposals. Step 3 joins a proposal to its deal's live event, else its
-- enquiry's, else the one its deposit request in force names, and lists it
-- when its deposit request names another or a deleted event; one that must
-- have an event is listed, too, when its floor plan is linked to a live event
-- other than that one. With none of these, one that must have an event joins
-- its floor plan's one live event, is listed when the plan reaches several,
-- or has an event made; one that need not joins its plan's one live event as
-- history when it is over, and is otherwise left. A deal of another venue
-- counts as none. A proposal under another's deal (its enquiry, of its venue,
-- is not its deal's) waits while that deal has no event, until a last round
-- decides it without the deal (under an open deal it waits on, with the
-- deal); it is listed when that deal and its enquiry are in different live
-- events. And a proposal that would be joined, or given an event, while its
-- undeleted deal's link names an event that has been deleted is listed.
CREATE OR REPLACE FUNCTION "spine_join_old_records"("at_most" integer DEFAULT NULL)
  RETURNS TABLE ("joined" integer, "events_made" integer, "listed" integer, "deals_skipped" integer)
  LANGUAGE plpgsql
  AS $join$
DECLARE
  -- Which records must have an event: the one definition (event-spine.ts and
  -- enquiry.ts in @omnitwin/types), written out. Each rule built on these is
  -- written where it is marked "(Rule: ...)".
  -- OPEN_OPPORTUNITY_STAGES: a deal at these stages still needs its event.
  open_deal_stages CONSTANT text[] := ARRAY['new', 'qualified', 'proposal_drafting', 'proposal_sent', 'negotiation', 'won'];
  -- SENT_PROPOSAL_STATUSES: the customer has been given the proposal.
  sent_proposal_statuses CONSTANT text[] := ARRAY['sent', 'changes_requested', 'accepted'];
  -- CLOSED_ENQUIRY_STATES: no further work is expected.
  closed_enquiry_states CONSTANT text[] := ARRAY['rejected', 'withdrawn', 'archived'];
  -- NON_BOOKING_ENQUIRY_TYPES: an enquiry of these types asks to book nothing;
  -- no type at all asks to book. Compared trimmed, as isBookingEnquiry does.
  non_booking_enquiry_types CONSTANT text[] := ARRAY['venue-access', 'venue-enquiry'];
  -- What JavaScript's String.prototype.trim() removes (its WhiteSpace and
  -- LineTerminator characters), so btrim(x, js_whitespace) is x.trim(): tab,
  -- line feed, vertical tab, form feed, carriage return, space, then U+00A0,
  -- U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and
  -- U+FEFF. The vertical tab is written \x0B: in an E'' string, \v is a plain
  -- "v". The \u escapes need a UTF8 database.
  js_whitespace CONSTANT text := E' \t\n\x0B\f\r\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF';
  -- The most quotes a bounded run reads: an enquiry's worked test reads quotes
  -- by enquiry with no index, once for every left-over enquiry in every round.
  release_quotes_at_most CONSTANT bigint := 1000;
  -- The longest a deal's update may wait for a writer's uncommitted open deal
  -- on the same event: below deadlock_timeout (1 s by default).
  deal_update_wait CONSTANT text := '100ms';
  -- (Rule: what a proposal with no event reaches) an undeleted proposal with
  -- no event reaches a live event of its venue through its deal's event,
  -- through its deposit request in force, or through its floor plan when the
  -- plan is linked to exactly one; a plan linked to several reaches them all,
  -- but only for a proposal that must have an event (the rule of step 3,
  -- written out again here: sent; or with an agreement; or with a deposit
  -- request in force; or a draft for a deal or an enquiry). Written once, here,
  -- and run with EXECUTE ... USING for the proposals of one record, at its
  -- venue ($1): an enquiry's ($2, by enquiry_id) or a deal's ($3, by
  -- opportunity_id), with sent_proposal_statuses as $4, and $5 whether deals'
  -- events count (not where step 2, deciding deals, asks it of a deal's
  -- enquiry). It returns the events reached, each once and in order, or '{}'.
  -- Read for an enquiry, a proposal's deal counts only when it is that
  -- enquiry's own: a deal of another enquiry, or of none, is read apart
  -- (other_deals, below). It reads
  -- only undeleted proposals with no event at that venue, so in steps 1 and 2
  -- a plain EXISTS on the same columns comes first, and the EXECUTE, planned
  -- afresh on every call, runs only when that finds one; with none, nothing
  -- is reached. (In step 3 the proposal being decided is itself one.)
  proposals_reach CONSTANT text := $reach$
    SELECT coalesce(array_agg(DISTINCT r."event_id" ORDER BY r."event_id"), '{}')
    FROM "proposals" s
    CROSS JOIN LATERAL (
      SELECT e."id" AS "event_id" FROM "opportunities" o JOIN "events" e ON e."id" = o."event_id"
        WHERE o."id" = s."opportunity_id" AND e."venue_id" = s."venue_id" AND e."deleted_at" IS NULL
          AND $5 AND ($2::uuid IS NULL OR o."source_enquiry_id" IS NOT DISTINCT FROM $2)
      UNION ALL
      SELECT e."id" FROM "proposal_deposit_requests" d JOIN "events" e ON e."id" = d."event_id"
        WHERE d."proposal_id" = s."id" AND d."cancelled_at" IS NULL AND e."deleted_at" IS NULL
      UNION ALL
      SELECT pl."id"
      FROM (SELECT y."id", count(*) OVER () AS "reached"
        FROM (SELECT DISTINCT e."id" FROM "event_configuration_links" k JOIN "events" e ON e."id" = k."event_id"
          WHERE k."configuration_id" = s."configuration_id" AND e."venue_id" = s."venue_id" AND e."deleted_at" IS NULL) y) pl
      WHERE pl."reached" = 1
        OR s."status" = ANY ($4)
        OR EXISTS (SELECT 1 FROM "proposal_contract_versions" a WHERE a."proposal_id" = s."id")
        OR EXISTS (SELECT 1 FROM "proposal_deposit_requests" d WHERE d."proposal_id" = s."id" AND d."cancelled_at" IS NULL)
        OR (s."status" = 'draft' AND (s."opportunity_id" IS NOT NULL OR s."enquiry_id" IS NOT NULL))
    ) r
    WHERE s."venue_id" = $1 AND s."deleted_at" IS NULL AND s."event_id" IS NULL
      AND (s."enquiry_id" = $2 OR s."opportunity_id" = $3)
  $reach$;
  -- (Rule: an enquiry's proposals under other deals) an undeleted proposal
  -- with no event of an enquiry ($2), at its venue ($1), whose deal, of that
  -- venue, comes from another enquiry or from none. That deal's event is no
  -- path of the enquiry's own, and the deal is decided by its own paths, maybe
  -- later in the run. Run with EXECUTE ... USING, after the same EXISTS as
  -- proposals_reach, it returns the live events those deals are in, each once
  -- and in order, or '{}', and whether one of those deals, undeleted, has no
  -- event yet and is still waited for. In a last round ($3) that is a deal
  -- not listed whose enquiry, of its venue, is in a live event (step 2 joins
  -- it there) or, but in a cycle round ($4), may become an event ($5, $6:
  -- the rule of step 1), has none, is not listed, and is open ($7: the
  -- closed states), so it can be made, or has an undeleted proposal with no
  -- event under another's deal, which it can follow once that proposal is
  -- joined. The test reads the rows as they stand when it is run, so what
  -- the round has done so far can change its answer: an enquiry listed
  -- earlier in the round is no longer waited for, and neither is a closed
  -- enquiry whose one such proposal was joined earlier in the round, until
  -- the next round joins the enquiry itself (Rounds, and Order and age,
  -- above).
  other_deals CONSTANT text := $other$
    SELECT coalesce(array_agg(DISTINCT e."id" ORDER BY e."id") FILTER (WHERE e."id" IS NOT NULL), '{}'),
      coalesce(bool_or(o."event_id" IS NULL AND o."deleted_at" IS NULL AND (NOT $3 OR (
        NOT EXISTS (SELECT 1 FROM "event_link_reviews" l WHERE l."subject_kind" = 'opportunity'
          AND l."subject_id" = o."id" AND l."resolved_at" IS NULL AND l."binding_review_id" IS NULL)
        AND EXISTS (SELECT 1 FROM "enquiries" q WHERE q."id" = o."source_enquiry_id" AND q."venue_id" = o."venue_id"
          AND (EXISTS (SELECT 1 FROM "events" qe WHERE qe."id" = q."event_id"
                AND qe."venue_id" = o."venue_id" AND qe."deleted_at" IS NULL)
            OR (NOT $4 AND q."event_id" IS NULL AND q."state" <> 'draft'
              AND (q."event_type" IS NULL OR btrim(q."event_type", $5) <> ALL ($6))
              AND NOT EXISTS (SELECT 1 FROM "event_link_reviews" l WHERE l."subject_kind" = 'enquiry'
                AND l."subject_id" = q."id" AND l."resolved_at" IS NULL AND l."binding_review_id" IS NULL)
              AND (q."state" <> ALL ($7)
                OR EXISTS (SELECT 1 FROM "proposals" s2
                  JOIN "opportunities" o2 ON o2."id" = s2."opportunity_id" AND o2."venue_id" = s2."venue_id"
                  WHERE s2."enquiry_id" = q."id" AND s2."venue_id" = q."venue_id" AND s2."deleted_at" IS NULL
                    AND s2."event_id" IS NULL AND o2."source_enquiry_id" IS DISTINCT FROM q."id")))))))), false)
    FROM "proposals" s
    JOIN "opportunities" o ON o."id" = s."opportunity_id" AND o."venue_id" = s."venue_id"
    LEFT JOIN "events" e ON e."id" = o."event_id" AND e."venue_id" = s."venue_id" AND e."deleted_at" IS NULL
    WHERE s."venue_id" = $1 AND s."enquiry_id" = $2 AND s."deleted_at" IS NULL AND s."event_id" IS NULL
      AND o."source_enquiry_id" IS DISTINCT FROM $2
  $other$;

  this_enquiry record;
  this_deal record;
  this_proposal record;
  v_round integer := 0;
  v_joined_before integer;
  v_may_make boolean := false;  -- this round may make an event: the round before joined nothing
  v_last boolean := false;      -- this round decides what waited on a deal of another enquiry's
  v_cycle boolean := false;     -- and that round, a cycle round, may read what it has itself made
  v_held boolean;            -- a decision this round held back for a later kind of round
  v_phase integer;
  v_locked boolean;          -- the record's rows are held: decide again, then act
  v_enquiry_locked uuid;     -- the enquiry this record's locking took, if any
  v_enquiry_shared uuid;     -- the enquiry it took FOR SHARE to read a made event's values from, if any
  v_deal_shared uuid;        -- the deal it took FOR SHARE to read a made event's occasion from, if any
  v_request_locked uuid;     -- the deposit request this record's locking took, if any
  v_a uuid[];                -- the live events an enquiry's undeleted bookings sit in
  v_c uuid[];                -- the live events its undeleted deals and proposals are joined to
  v_m uuid[];                -- the two together
  v_b uuid[];                -- the live events a floor plan is linked to
  v_p uuid[];                -- the live events proposals with no event reach (proposals_reach)
  v_bp uuid[];               -- an enquiry's floor plan's events and its proposals' (v_b and v_p) together
  v_open boolean;            -- the enquiry has an undeleted proposal with no event at its venue
  v_x uuid[];                -- the live events its proposals' deals of others are in (other_deals)
  v_xu boolean;              -- one of those deals has no event yet
  v_must boolean;            -- the proposal must have an event
  v_candidates uuid[];
  v_target uuid;
  v_path text;
  v_reason text;
  v_detail text;
  v_make boolean;
  v_second boolean;
  v_left boolean;
  v_for_enquiry boolean;     -- the event is made for the record's enquiry, which joins it
  v_name text;               -- what an event the join makes is named by, before the naming rule
  v_client text;             -- its client's name, before the naming rule
  v_type text;               -- its occasion
  v_fixture text;            -- its fixture_source
  v_q_id uuid;               -- a deal's or a proposal's enquiry, when it is of the record's venue
  v_q_event uuid;
  v_q_name text;
  v_q_type text;
  v_q_fixture text;
  v_q_may_become boolean;
  v_q_reaches boolean;       -- something of the enquiry's own reaches a live event
  v_deal_type text;
  v_deal_id uuid;            -- a proposal's deal, when it is of the proposal's venue
  v_deal_enquiry uuid;       -- that deal's enquiry
  v_deal_waits boolean;      -- that deal, undeleted, has no event yet
  v_deal_event uuid;         -- that deal's link, when the deal is undeleted: the event the count reads for it
  v_cross boolean;           -- the proposal's enquiry, of its venue, is not its deal's
  v_q_live uuid;             -- the live event of a proposal's enquiry
  v_elsewhere uuid[];        -- the other events a deal's undeleted proposals are already in
  v_base uuid;
  v_asked uuid;
  v_request uuid;
  v_request_event uuid;
  v_lock_timeout text;
  v_waited uuid[] := '{}';   -- deals whose update gave up on a writer in this run: not tried again in it
  v_deals_tried uuid[] := '{}';  -- deals it went on to lock, to write or list them
  v_made uuid[] := '{}';
  v_constraint text;
  v_rows integer;
  v_joined integer := 0;
  v_events_made integer := 0;
  v_listed integer := 0;
  v_considered bigint;
  v_quotes bigint;
BEGIN
  -- Given at_most (the release's own call passes it), the run first counts
  -- what its three steps would read, by the predicates of their loops below,
  -- exactly: enquiries that may become an event with none, undeleted deals
  -- with none, undeleted proposals with none, and the quotes it would read
  -- (release_quotes_at_most, above), and says which way it goes in a NOTICE
  -- either way (counts and bounds, no text of any record). Over at_most, or
  -- over that many quotes, it changes nothing and returns zeros; the nightly's
  -- run, which takes row locks only, joins them.
  IF "at_most" IS NOT NULL THEN
    v_considered := (SELECT count(*) FROM "enquiries" q
        WHERE q."event_id" IS NULL AND q."state" <> 'draft'
          AND (q."event_type" IS NULL OR btrim(q."event_type", js_whitespace) <> ALL (non_booking_enquiry_types)))
      + (SELECT count(*) FROM "opportunities" o WHERE o."deleted_at" IS NULL AND o."event_id" IS NULL)
      + (SELECT count(*) FROM "proposals" p WHERE p."deleted_at" IS NULL AND p."event_id" IS NULL);
    v_quotes := (SELECT count(*) FROM "quotes");
    IF v_considered > "at_most" OR v_quotes > release_quotes_at_most THEN
      IF v_considered > "at_most" THEN
        RAISE NOTICE 'spine_join_old_records: % records to consider, more than %: nothing joined; the nightly run joins them',
          v_considered, "at_most";
      ELSE
        RAISE NOTICE 'spine_join_old_records: % quotes to read, more than %: nothing joined; the nightly run joins them',
          v_quotes, release_quotes_at_most;
      END IF;
      "joined" := 0;
      "events_made" := 0;
      "listed" := 0;
      "deals_skipped" := 0;
      RETURN NEXT;
      RETURN;
    END IF;
    RAISE NOTICE 'spine_join_old_records: % records to consider, at most %: joining them now', v_considered, "at_most";
  END IF;

  -- 0. An open question whose record has its event by now (a writer gave it
  --    one) is closed: joined, to that event, by nobody. A question a person
  --    is answering at this moment is left to them.
  WITH "answered" AS (
    SELECT v."id", s."event_id"
    FROM "event_link_reviews" v
    CROSS JOIN LATERAL (SELECT CASE v."subject_kind"
        WHEN 'enquiry' THEN (SELECT q."event_id" FROM "enquiries" q WHERE q."id" = v."subject_id")
        WHEN 'opportunity' THEN (SELECT o."event_id" FROM "opportunities" o WHERE o."id" = v."subject_id")
        WHEN 'proposal' THEN (SELECT p."event_id" FROM "proposals" p WHERE p."id" = v."subject_id")
      END AS "event_id") s
    WHERE v."resolved_at" IS NULL AND v."binding_review_id" IS NULL AND s."event_id" IS NOT NULL
    FOR NO KEY UPDATE OF v SKIP LOCKED
  )
  UPDATE "event_link_reviews" v
  SET "resolution" = 'joined', "resolved_event_id" = a."event_id", "resolved_at" = now(), "resolved_by" = NULL
  FROM "answered" a
  WHERE v."id" = a."id";

  -- Steps 1 to 3, in rounds (at most ten). A round joins; one entered after a
  -- round that joined nothing may also make events; one entered after a make
  -- round that changed nothing also decides what waited on another's deal.
  LOOP
    v_round := v_round + 1;
    v_joined_before := v_joined;
    v_held := false;

  -- 1. Enquiries that may become an event, with none. ----------------------
  <<enquiry_loop>>
  FOR this_enquiry IN
    SELECT q."id", q."venue_id", q."state", q."event_type", q."configuration_id", q."first_response_at"
    FROM "enquiries" q
    WHERE q."event_id" IS NULL
      -- (Rule: an enquiry that may become an event, enquiryMayBecomeEvent)
      -- not a draft, and asks to book the venue's rooms.
      AND q."state" <> 'draft'
      AND (q."event_type" IS NULL OR btrim(q."event_type", js_whitespace) <> ALL (non_booking_enquiry_types))
    ORDER BY q."created_at", q."id"
  LOOP
    v_locked := false;
    LOOP
      -- Decided on a plain read, then again under its lock.
      CONTINUE enquiry_loop WHEN EXISTS (SELECT 1 FROM "event_link_reviews" l
        WHERE l."subject_kind" = 'enquiry' AND l."subject_id" = this_enquiry."id"
          AND l."resolved_at" IS NULL AND l."binding_review_id" IS NULL);
      -- (Rule: what of an enquiry's own reaches an event) its held dates (A),
      -- its deals and proposals with an event (C), and (B) its floor plan with
      -- what its proposals with no event reach (proposals_reach); steps 2 and
      -- 3 ask the same question of a record's enquiry.
      v_a := ARRAY(SELECT DISTINCT e."id" FROM "bookings" b JOIN "events" e ON e."id" = b."event_id"
        WHERE b."enquiry_id" = this_enquiry."id" AND b."deleted_at" IS NULL
          AND e."venue_id" = this_enquiry."venue_id" AND e."deleted_at" IS NULL
        ORDER BY e."id");
      v_c := ARRAY(SELECT DISTINCT e."id"
        FROM (SELECT o."event_id" FROM "opportunities" o
                WHERE o."source_enquiry_id" = this_enquiry."id" AND o."deleted_at" IS NULL
              UNION ALL
              SELECT p."event_id" FROM "proposals" p
                WHERE p."enquiry_id" = this_enquiry."id" AND p."deleted_at" IS NULL) k
        JOIN "events" e ON e."id" = k."event_id"
        WHERE e."venue_id" = this_enquiry."venue_id" AND e."deleted_at" IS NULL
        ORDER BY e."id");
      v_m := ARRAY(SELECT DISTINCT y FROM unnest(v_a || v_c) AS y ORDER BY y);
      v_b := ARRAY(SELECT DISTINCT e."id" FROM "event_configuration_links" k JOIN "events" e ON e."id" = k."event_id"
        WHERE k."configuration_id" = this_enquiry."configuration_id"
          AND e."venue_id" = this_enquiry."venue_id" AND e."deleted_at" IS NULL
        ORDER BY e."id");
      v_p := '{}';
      v_open := EXISTS (SELECT 1 FROM "proposals" s WHERE s."enquiry_id" = this_enquiry."id"
        AND s."venue_id" = this_enquiry."venue_id" AND s."deleted_at" IS NULL AND s."event_id" IS NULL);
      IF v_open THEN
        EXECUTE proposals_reach INTO v_p USING this_enquiry."venue_id", this_enquiry."id", NULL::uuid, sent_proposal_statuses, true;
      END IF;
      v_bp := ARRAY(SELECT DISTINCT y FROM unnest(v_b || v_p) AS y ORDER BY y);

      v_reason := NULL;
      v_target := NULL;
      v_make := false;
      IF cardinality(v_m) > 1 THEN
        v_reason := 'reaches_many_events';
        v_candidates := v_m;
        v_detail := format('Its held dates, deals and proposals sit in %s events.', cardinality(v_m));
      ELSIF cardinality(v_m) = 1 AND NOT (v_bp <@ v_m) THEN
        v_reason := 'paths_disagree';
        v_candidates := ARRAY(SELECT DISTINCT y FROM unnest(v_m || v_bp) AS y ORDER BY y);
        v_detail := CASE WHEN v_p <@ v_m
          THEN 'Its held dates, deals and proposals sit in one event, and its floor plan is linked to another.'
          ELSE 'Its held dates, deals and proposals sit in one event, and a proposal of it with no event reaches another.'
        END;
      ELSIF cardinality(v_m) = 1 THEN
        v_target := v_m[1];
        v_path := CASE
          WHEN v_target = ANY (v_a) THEN 'enquiry_bookings'
          WHEN EXISTS (SELECT 1 FROM "opportunities" o WHERE o."source_enquiry_id" = this_enquiry."id"
            AND o."deleted_at" IS NULL AND o."event_id" = v_target) THEN 'deal'
          ELSE 'proposal'
        END;
      ELSIF cardinality(v_bp) > 1 THEN
        v_reason := 'reaches_many_events';
        v_candidates := v_bp;
        v_detail := CASE
          WHEN cardinality(v_p) = 0 THEN format('Its floor plan is linked to %s events.', cardinality(v_bp))
          WHEN cardinality(v_b) = 0 THEN format('Its proposals with no event reach %s events.', cardinality(v_bp))
          ELSE format('Its floor plan and its proposals with no event reach %s events between them.', cardinality(v_bp))
        END;
      ELSIF cardinality(v_bp) = 1 THEN
        v_target := v_bp[1];
        -- Its own floor plan's link; otherwise a proposal of it with no event
        -- reaches it.
        v_path := CASE WHEN v_target = ANY (v_b) THEN 'plan_link' ELSE 'proposal' END;
      ELSE
        -- Nothing of its own reaches an event: the deals of its proposals
        -- under another's deal decide (other_deals), and while one of those
        -- deals has no event yet it waits (in a last round, for one that
        -- other_deals still reads as waited for).
        v_x := '{}';
        v_xu := false;
        IF v_open THEN
          EXECUTE other_deals INTO v_x, v_xu USING this_enquiry."venue_id", this_enquiry."id", v_last, v_cycle,
            js_whitespace, non_booking_enquiry_types, closed_enquiry_states;
        END IF;
        IF v_xu AND cardinality(v_x) > 0 THEN
          v_held := true;
          CONTINUE enquiry_loop;
        ELSIF cardinality(v_x) > 1 THEN
          v_reason := 'reaches_many_events';
          v_candidates := v_x;
          v_detail := format('Its proposals under other deals reach %s events.', cardinality(v_x));
        ELSIF cardinality(v_x) = 1 THEN
          v_target := v_x[1];
          v_path := 'proposal';
        ELSIF this_enquiry."state" <> ALL (closed_enquiry_states)
          -- (Rule: an open enquiry) not in CLOSED_ENQUIRY_STATES; (Rule: a worked
          -- enquiry, enquiryWorked) a first reply; a live hold, booking or
          -- viewing; an undeleted deal, proposal or quote.
          AND (this_enquiry."first_response_at" IS NOT NULL
            OR EXISTS (SELECT 1 FROM "bookings" b WHERE b."enquiry_id" = this_enquiry."id" AND b."deleted_at" IS NULL
              AND b."status" = 'active' AND b."kind" IN ('hold', 'ink', 'viewing'))
            OR EXISTS (SELECT 1 FROM "opportunities" o WHERE o."source_enquiry_id" = this_enquiry."id" AND o."deleted_at" IS NULL)
            OR EXISTS (SELECT 1 FROM "proposals" p WHERE p."enquiry_id" = this_enquiry."id" AND p."deleted_at" IS NULL)
            OR EXISTS (SELECT 1 FROM "quotes" t WHERE t."enquiry_id" = this_enquiry."id" AND t."deleted_at" IS NULL)) THEN
          -- An event is made only in a make round, and not while a deal of
          -- one of its proposals under another's deal is waited for (above).
          IF v_xu OR NOT v_may_make THEN
            v_held := true;
            CONTINUE enquiry_loop;
          END IF;
          v_make := true;
          v_path := 'new_event';
        ELSE
          CONTINUE enquiry_loop;
        END IF;
      END IF;

      EXIT WHEN v_locked;
      -- Its own row: still no event, and still as read.
      PERFORM 1 FROM "enquiries" q
      WHERE q."id" = this_enquiry."id" AND q."event_id" IS NULL AND q."state" = this_enquiry."state"
        AND q."event_type" IS NOT DISTINCT FROM this_enquiry."event_type"
        AND q."configuration_id" IS NOT DISTINCT FROM this_enquiry."configuration_id"
      FOR NO KEY UPDATE SKIP LOCKED;
      CONTINUE enquiry_loop WHEN NOT FOUND;
      v_locked := true;
    END LOOP;

    IF v_reason IS NOT NULL THEN
      INSERT INTO "event_link_reviews" ("venue_id", "subject_kind", "subject_id", "reason", "candidate_event_ids", "detail")
      VALUES (this_enquiry."venue_id", 'enquiry', this_enquiry."id", v_reason, v_candidates, v_detail)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_listed := v_listed + v_rows;
      CONTINUE;
    END IF;
    IF v_make THEN
      SELECT q."name", q."fixture_source" INTO v_name, v_fixture FROM "enquiries" q WHERE q."id" = this_enquiry."id";
      v_client := v_name;
      v_type := this_enquiry."event_type";
      -- (Rule: an event the join makes; the same statement in steps 1, 2 and
      -- 3) a draft with no dates and no guests, made by nobody; named by its
      -- record, trimmed and cut to 200, or 'Event' when that is blank or holds
      -- an '@' (an event is never named by an email address, event-name.ts);
      -- its client's name the same way, or none; its occasion trimmed and cut
      -- to 80.
      INSERT INTO "events" ("venue_id", "name", "client_name", "event_type", "status", "guest_count", "created_by", "fixture_source")
      VALUES (this_enquiry."venue_id",
        CASE WHEN btrim(coalesce(v_name, ''), js_whitespace) = '' OR strpos(v_name, '@') > 0
          THEN 'Event' ELSE left(btrim(v_name, js_whitespace), 200) END,
        CASE WHEN btrim(coalesce(v_client, ''), js_whitespace) = '' OR strpos(v_client, '@') > 0
          THEN NULL ELSE left(btrim(v_client, js_whitespace), 200) END,
        left(nullif(btrim(v_type, js_whitespace), ''), 80), 'draft', 0, NULL, v_fixture)
      RETURNING "id" INTO v_target;
      v_made := v_made || v_target;
      v_events_made := v_events_made + 1;
    ELSE
      PERFORM 1 FROM "events" e WHERE e."id" = v_target AND e."deleted_at" IS NULL FOR KEY SHARE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
    END IF;
    UPDATE "enquiries" SET "event_id" = v_target WHERE "id" = this_enquiry."id";
    INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
    VALUES (this_enquiry."venue_id", 'enquiry', this_enquiry."id", v_target, v_path, v_make);
    v_joined := v_joined + 1;
  END LOOP;

  -- 2. Deals with no event, oldest first. ------------------------------------
  <<deal_loop>>
  FOR this_deal IN
    SELECT o."id", o."venue_id", o."stage", o."source_enquiry_id", o."title", o."event_type"
    FROM "opportunities" o
    WHERE o."deleted_at" IS NULL AND o."event_id" IS NULL AND o."id" <> ALL (v_waited)
    ORDER BY o."created_at", o."id"
  LOOP
    v_locked := false;
    v_enquiry_locked := NULL;
    v_enquiry_shared := NULL;
    LOOP
      -- A listed deal waits for a person, and so does one whose enquiry is listed.
      CONTINUE deal_loop WHEN EXISTS (SELECT 1 FROM "event_link_reviews" l
        WHERE l."resolved_at" IS NULL AND l."binding_review_id" IS NULL
          AND ((l."subject_kind" = 'opportunity' AND l."subject_id" = this_deal."id")
            OR (l."subject_kind" = 'enquiry' AND l."subject_id" = this_deal."source_enquiry_id")));
      -- Its enquiry, when it is of the deal's venue, and the live event it is joined to.
      SELECT q."id", q."event_id", q."name", q."event_type", q."fixture_source",
        -- The rule of step 1: an enquiry that may become an event.
        (q."state" <> 'draft' AND (q."event_type" IS NULL OR btrim(q."event_type", js_whitespace) <> ALL (non_booking_enquiry_types))),
        -- The rule of step 1, but for its deals: what of an enquiry's own
        -- reaches an event. Its deals are left out: one joined in this same
        -- step joined by its own paths, and the enquiry follows its deals the
        -- next round, so no deal waits on another. (In a pass that may make,
        -- the next open deal of the enquiry, with nothing of its own, then
        -- has an event made for the enquiry: Order and age, above.)
        (EXISTS (SELECT 1 FROM "bookings" b JOIN "events" e ON e."id" = b."event_id"
            WHERE b."enquiry_id" = q."id" AND b."deleted_at" IS NULL AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL)
          OR EXISTS (SELECT 1 FROM "proposals" p JOIN "events" e ON e."id" = p."event_id"
            WHERE p."enquiry_id" = q."id" AND p."deleted_at" IS NULL AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL)
          OR EXISTS (SELECT 1 FROM "event_configuration_links" k JOIN "events" e ON e."id" = k."event_id"
            WHERE k."configuration_id" = q."configuration_id" AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL))
      INTO v_q_id, v_q_event, v_q_name, v_q_type, v_q_fixture, v_q_may_become, v_q_reaches
      FROM "enquiries" q
      WHERE q."id" = this_deal."source_enquiry_id" AND q."venue_id" = this_deal."venue_id";
      v_target := (SELECT e."id" FROM "events" e
        WHERE e."id" = v_q_event AND e."venue_id" = this_deal."venue_id" AND e."deleted_at" IS NULL);

      v_second := false;
      v_make := false;
      v_for_enquiry := false;
      v_reason := NULL;
      v_path := 'enquiry';
      IF v_target IS NULL AND this_deal."stage" = ANY (open_deal_stages) THEN
        -- No live event of its enquiry's reaches it. When the enquiry may
        -- become one and has none, and something of the enquiry's own reaches
        -- an event (with what its proposals with no event reach: the rule of
        -- step 1), step 1 could not settle the enquiry (a row it could not
        -- have at once, or one a writer changed since): the deal waits for it.
        v_for_enquiry := v_q_id IS NOT NULL AND v_q_event IS NULL AND v_q_may_become;
        IF v_for_enquiry AND NOT v_q_reaches THEN
          IF EXISTS (SELECT 1 FROM "proposals" s WHERE s."enquiry_id" = v_q_id
              AND s."venue_id" = this_deal."venue_id" AND s."deleted_at" IS NULL AND s."event_id" IS NULL) THEN
            EXECUTE proposals_reach INTO v_p USING this_deal."venue_id", v_q_id, NULL::uuid, sent_proposal_statuses, false;
            v_q_reaches := cardinality(v_p) > 0;
            -- With none, what the enquiry's proposals under other deals reach,
            -- or one of those deals with no event yet (the rule of step 1).
            IF NOT v_q_reaches THEN
              EXECUTE other_deals INTO v_x, v_xu USING this_deal."venue_id", v_q_id, v_last, v_cycle,
                js_whitespace, non_booking_enquiry_types, closed_enquiry_states;
              v_q_reaches := cardinality(v_x) > 0 OR v_xu;
              v_held := v_held OR v_xu;
            END IF;
          END IF;
        END IF;
        CONTINUE deal_loop WHEN v_for_enquiry AND v_q_reaches;
        -- Otherwise what its own proposals with no event reach decides
        -- (proposals_reach): one live event, it joins it (the one-open-deal
        -- rule below still lists it where an open deal already is); several,
        -- it is listed; none, an event is made, for its enquiry when that may
        -- become one and has none (the deal then joins it through its
        -- enquiry).
        v_p := '{}';
        IF EXISTS (SELECT 1 FROM "proposals" s WHERE s."opportunity_id" = this_deal."id"
            AND s."venue_id" = this_deal."venue_id" AND s."deleted_at" IS NULL AND s."event_id" IS NULL) THEN
          EXECUTE proposals_reach INTO v_p USING this_deal."venue_id", NULL::uuid, this_deal."id", sent_proposal_statuses, true;
        END IF;
        IF cardinality(v_p) > 1 THEN
          v_reason := 'reaches_many_events';
          v_candidates := v_p;
          v_detail := format('Its proposals with no event reach %s events.', cardinality(v_p));
          v_for_enquiry := false;
        ELSIF cardinality(v_p) = 1 THEN
          v_target := v_p[1];
          v_path := 'proposal';
          v_for_enquiry := false;
        ELSIF NOT v_may_make THEN
          -- An event is made only in a make round.
          v_held := true;
          CONTINUE deal_loop;
        ELSE
          v_make := true;
        END IF;
      ELSIF v_target IS NULL THEN
        -- A closed deal whose enquiry has no live event is left, whatever its
        -- proposals reach.
        CONTINUE deal_loop;
      END IF;
      IF v_target IS NOT NULL THEN
        -- (Rule: an open deal) at a stage in OPEN_OPPORTUNITY_STAGES. An open
        -- deal is not joined where an open deal already is.
        v_second := this_deal."stage" = ANY (open_deal_stages) AND EXISTS (SELECT 1 FROM "opportunities" o
          WHERE o."event_id" = v_target AND o."id" <> this_deal."id"
            AND o."deleted_at" IS NULL AND o."stage" = ANY (open_deal_stages));
      END IF;
      -- (Rule: a deal and its proposals are in one event) the count reads an
      -- undeleted proposal and its undeleted deal, of one venue, on two events
      -- as a disagreeing link, and the join writes none. A deal that would
      -- join an event, or be given a new one, while an undeleted proposal
      -- under it is already in another is listed instead, with the live
      -- events of the two: a person decides. (One that would be listed as a
      -- second open deal joins nothing, and is listed for that, below.)
      IF v_reason IS NULL AND NOT v_second THEN
        v_elsewhere := ARRAY(SELECT DISTINCT s."event_id" FROM "proposals" s
          WHERE s."opportunity_id" = this_deal."id" AND s."venue_id" = this_deal."venue_id" AND s."deleted_at" IS NULL
            AND s."event_id" IS NOT NULL AND s."event_id" IS DISTINCT FROM v_target);
        IF cardinality(v_elsewhere) > 0 THEN
          v_reason := 'paths_disagree';
          v_candidates := ARRAY(SELECT e."id" FROM "events" e
            WHERE e."id" = ANY (v_elsewhere || v_target) AND e."deleted_at" IS NULL ORDER BY e."id");
          v_detail := 'A proposal under it is in another event than the one the deal would be given.';
          v_make := false;
          v_for_enquiry := false;
        END IF;
      END IF;

      EXIT WHEN v_locked;
      v_deals_tried := v_deals_tried || this_deal."id";
      -- What it will write or list, and what it decided that from: its
      -- enquiry first, when it has one of its venue, FOR NO KEY UPDATE when the
      -- event is made for it, and otherwise FOR SHARE with its event still as
      -- read, so no writer moves the enquiry's link while the deal is decided
      -- from it (and an event made by the deal takes its client's name and
      -- occasion from a row it holds); then the deal, still with no event and
      -- still as read, its title and occasion with the rest.
      IF v_for_enquiry THEN
        PERFORM 1 FROM "enquiries" q WHERE q."id" = v_q_id AND q."event_id" IS NULL FOR NO KEY UPDATE SKIP LOCKED;
        CONTINUE deal_loop WHEN NOT FOUND;
        v_enquiry_locked := v_q_id;
      ELSIF v_q_id IS NOT NULL THEN
        PERFORM 1 FROM "enquiries" q WHERE q."id" = v_q_id AND q."event_id" IS NOT DISTINCT FROM v_q_event FOR SHARE SKIP LOCKED;
        CONTINUE deal_loop WHEN NOT FOUND;
        v_enquiry_shared := v_q_id;
      END IF;
      PERFORM 1 FROM "opportunities" o
      WHERE o."id" = this_deal."id" AND o."event_id" IS NULL AND o."deleted_at" IS NULL
        AND o."stage" = this_deal."stage"
        AND o."source_enquiry_id" IS NOT DISTINCT FROM this_deal."source_enquiry_id"
        AND o."title" IS NOT DISTINCT FROM this_deal."title"
        AND o."event_type" IS NOT DISTINCT FROM this_deal."event_type"
      FOR NO KEY UPDATE SKIP LOCKED;
      CONTINUE deal_loop WHEN NOT FOUND;
      v_locked := true;
    END LOOP;
    -- Decided again under the locks: an enquiry it will write must be one it
    -- holds, and so must the enquiry it decided the deal from.
    CONTINUE WHEN v_for_enquiry AND v_enquiry_locked IS DISTINCT FROM v_q_id;
    CONTINUE WHEN v_q_id IS NOT NULL
      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;

    IF v_reason IS NOT NULL THEN
      INSERT INTO "event_link_reviews" ("venue_id", "subject_kind", "subject_id", "reason", "candidate_event_ids", "detail")
      VALUES (this_deal."venue_id", 'opportunity', this_deal."id", v_reason, v_candidates, v_detail)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_listed := v_listed + v_rows;
      CONTINUE;
    END IF;
    IF v_target IS NOT NULL THEN
      IF NOT v_second THEN
        PERFORM 1 FROM "events" e WHERE e."id" = v_target AND e."deleted_at" IS NULL FOR KEY SHARE SKIP LOCKED;
        CONTINUE WHEN NOT FOUND;
        -- The first wait (see above): an open deal a writer has put on the same
        -- event and not committed is met here by the one-open-deal index. The
        -- update waits for that writer at most deal_update_wait, once in a run;
        -- if it commits, this deal is listed instead, and if not, the deal is
        -- left to the next run. Any other unique violation stops the run.
        v_left := false;
        v_lock_timeout := current_setting('lock_timeout');
        BEGIN
          PERFORM set_config('lock_timeout', deal_update_wait, true);
          UPDATE "opportunities" SET "event_id" = v_target WHERE "id" = this_deal."id";
          PERFORM set_config('lock_timeout', v_lock_timeout, true);
          INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
          VALUES (this_deal."venue_id", 'opportunity', this_deal."id", v_target, v_path, false);
          v_joined := v_joined + 1;
        EXCEPTION
          WHEN unique_violation THEN
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            PERFORM set_config('lock_timeout', v_lock_timeout, true);
            IF v_constraint IS DISTINCT FROM 'opportunities_one_open_per_event' THEN
              RAISE;
            END IF;
            v_second := true;
          WHEN lock_not_available THEN
            PERFORM set_config('lock_timeout', v_lock_timeout, true);
            v_left := true;
            v_waited := v_waited || this_deal."id";
        END;
        CONTINUE WHEN v_left;
      END IF;
      IF v_second THEN
        INSERT INTO "event_link_reviews" ("venue_id", "subject_kind", "subject_id", "reason", "candidate_event_ids", "detail")
        VALUES (this_deal."venue_id", 'opportunity', this_deal."id", 'second_open_deal', ARRAY[v_target],
          CASE v_path WHEN 'proposal' THEN 'The one event its proposals with no event reach already has an open deal.'
            ELSE 'The event its enquiry is joined to already has an open deal.' END)
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        v_listed := v_listed + v_rows;
      END IF;
      CONTINUE;
    END IF;

    -- An event made for it: named for its enquiry when the enquiry joins it,
    -- otherwise by the deal; its client is the enquiry's, when it has one.
    IF v_for_enquiry THEN
      v_name := v_q_name;
      v_type := coalesce(nullif(btrim(v_q_type, js_whitespace), ''), this_deal."event_type");
    ELSE
      v_name := this_deal."title";
      v_type := coalesce(nullif(btrim(this_deal."event_type", js_whitespace), ''), v_q_type);
    END IF;
    v_client := v_q_name;
    v_fixture := v_q_fixture;
    -- (Rule: an event the join makes; as in step 1.)
    INSERT INTO "events" ("venue_id", "name", "client_name", "event_type", "status", "guest_count", "created_by", "fixture_source")
    VALUES (this_deal."venue_id",
      CASE WHEN btrim(coalesce(v_name, ''), js_whitespace) = '' OR strpos(v_name, '@') > 0
        THEN 'Event' ELSE left(btrim(v_name, js_whitespace), 200) END,
      CASE WHEN btrim(coalesce(v_client, ''), js_whitespace) = '' OR strpos(v_client, '@') > 0
        THEN NULL ELSE left(btrim(v_client, js_whitespace), 200) END,
      left(nullif(btrim(v_type, js_whitespace), ''), 80), 'draft', 0, NULL, v_fixture)
    RETURNING "id" INTO v_target;
    v_made := v_made || v_target;
    v_events_made := v_events_made + 1;
    IF v_for_enquiry THEN
      UPDATE "enquiries" SET "event_id" = v_target WHERE "id" = v_q_id;
      INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
      VALUES (this_deal."venue_id", 'enquiry', v_q_id, v_target, 'new_event', true);
      v_joined := v_joined + 1;
    END IF;
    UPDATE "opportunities" SET "event_id" = v_target WHERE "id" = this_deal."id";
    INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
    VALUES (this_deal."venue_id", 'opportunity', this_deal."id", v_target,
      CASE WHEN v_for_enquiry THEN 'enquiry' ELSE 'new_event' END, NOT v_for_enquiry);
    v_joined := v_joined + 1;
  END LOOP;

  -- 3. Proposals with no event, oldest first: in phase 1 those that reach an
  --    existing event, then in phase 2 those for which an event is made. ----
  FOR v_phase IN 1..2 LOOP
  <<proposal_loop>>
  FOR this_proposal IN
    SELECT p."id", p."venue_id", p."status", p."opportunity_id", p."enquiry_id", p."configuration_id", p."title"
    FROM "proposals" p
    WHERE p."deleted_at" IS NULL AND p."event_id" IS NULL
    ORDER BY p."created_at", p."id"
  LOOP
    v_locked := false;
    v_enquiry_locked := NULL;
    v_enquiry_shared := NULL;
    v_deal_shared := NULL;
    v_request_locked := NULL;
    LOOP
      -- A listed proposal waits for a person, and so does one whose enquiry is
      -- listed; one whose open deal has no event waits with its deal.
      CONTINUE proposal_loop WHEN EXISTS (SELECT 1 FROM "event_link_reviews" l
        WHERE l."resolved_at" IS NULL AND l."binding_review_id" IS NULL
          AND ((l."subject_kind" = 'proposal' AND l."subject_id" = this_proposal."id")
            OR (l."subject_kind" = 'enquiry' AND l."subject_id" = this_proposal."enquiry_id")));
      CONTINUE proposal_loop WHEN EXISTS (SELECT 1 FROM "opportunities" o
        WHERE o."id" = this_proposal."opportunity_id" AND o."venue_id" = this_proposal."venue_id" AND o."event_id" IS NULL
          AND o."deleted_at" IS NULL AND o."stage" = ANY (open_deal_stages));
      -- Its enquiry, when it is of the proposal's venue.
      SELECT q."id", q."event_id", q."name", q."event_type", q."fixture_source",
        -- The rule of step 1: an enquiry that may become an event.
        (q."state" <> 'draft' AND (q."event_type" IS NULL OR btrim(q."event_type", js_whitespace) <> ALL (non_booking_enquiry_types))),
        -- The rule of step 1: what of an enquiry's own reaches an event.
        (EXISTS (SELECT 1 FROM "bookings" b JOIN "events" e ON e."id" = b."event_id"
            WHERE b."enquiry_id" = q."id" AND b."deleted_at" IS NULL AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL)
          OR EXISTS (SELECT 1 FROM "opportunities" o JOIN "events" e ON e."id" = o."event_id"
            WHERE o."source_enquiry_id" = q."id" AND o."deleted_at" IS NULL AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL)
          OR EXISTS (SELECT 1 FROM "proposals" p JOIN "events" e ON e."id" = p."event_id"
            WHERE p."enquiry_id" = q."id" AND p."deleted_at" IS NULL AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL)
          OR EXISTS (SELECT 1 FROM "event_configuration_links" k JOIN "events" e ON e."id" = k."event_id"
            WHERE k."configuration_id" = q."configuration_id" AND e."venue_id" = q."venue_id" AND e."deleted_at" IS NULL))
      INTO v_q_id, v_q_event, v_q_name, v_q_type, v_q_fixture, v_q_may_become, v_q_reaches
      FROM "enquiries" q
      WHERE q."id" = this_proposal."enquiry_id" AND q."venue_id" = this_proposal."venue_id";
      -- Its deal, when it is of the proposal's venue (another venue's deal
      -- counts as none), and base: the live event of its deal, else of its
      -- enquiry.
      SELECT o."id", o."event_type", o."source_enquiry_id", o."event_id" IS NULL AND o."deleted_at" IS NULL, e."id",
        CASE WHEN o."deleted_at" IS NULL THEN o."event_id" END
      INTO v_deal_id, v_deal_type, v_deal_enquiry, v_deal_waits, v_base, v_deal_event
      FROM "opportunities" o
      LEFT JOIN "events" e ON e."id" = o."event_id" AND e."venue_id" = this_proposal."venue_id" AND e."deleted_at" IS NULL
      WHERE o."id" = this_proposal."opportunity_id" AND o."venue_id" = this_proposal."venue_id";
      v_q_live := (SELECT e."id" FROM "events" e WHERE e."id" = v_q_event AND e."deleted_at" IS NULL);
      -- (Rule: a proposal under another enquiry's deal) its enquiry, of its
      -- venue, is not its deal's. While that deal has no event yet it waits,
      -- as for an open deal, until the last round.
      v_cross := v_deal_id IS NOT NULL AND v_q_id IS NOT NULL AND v_deal_enquiry IS DISTINCT FROM v_q_id;
      IF v_cross AND v_deal_waits AND NOT v_last THEN
        v_held := true;
        CONTINUE proposal_loop;
      END IF;
      v_path := 'deal';
      IF v_base IS NULL THEN
        v_path := 'enquiry';
        v_base := v_q_live;
      END IF;
      -- asked: the event its deposit request in force names (one is in force at most).
      SELECT d."id", d."event_id" INTO v_request, v_request_event
      FROM "proposal_deposit_requests" d
      WHERE d."proposal_id" = this_proposal."id" AND d."cancelled_at" IS NULL;
      v_asked := (SELECT e."id" FROM "events" e WHERE e."id" = v_request_event AND e."deleted_at" IS NULL);
      -- Its floor plan's live events.
      v_b := ARRAY(SELECT DISTINCT e."id" FROM "event_configuration_links" k JOIN "events" e ON e."id" = k."event_id"
        WHERE k."configuration_id" = this_proposal."configuration_id"
          AND e."venue_id" = this_proposal."venue_id" AND e."deleted_at" IS NULL
        ORDER BY e."id");
      -- (Rule: a proposal that must have an event, proposalMustHaveEvent; the
      -- loop reads undeleted proposals only) sent; or with an agreement; or
      -- with a deposit request in force; or a draft for a deal or an enquiry.
      v_must := this_proposal."status" = ANY (sent_proposal_statuses)
        OR EXISTS (SELECT 1 FROM "proposal_contract_versions" a WHERE a."proposal_id" = this_proposal."id")
        OR v_request IS NOT NULL
        OR (this_proposal."status" = 'draft'
          AND (this_proposal."opportunity_id" IS NOT NULL OR this_proposal."enquiry_id" IS NOT NULL));

      v_reason := NULL;
      v_target := NULL;
      v_make := false;
      v_for_enquiry := false;
      IF v_request_event IS NOT NULL AND v_asked IS NULL THEN
        -- Its deposit request names an event that has been deleted: a person decides.
        v_reason := 'paths_disagree';
        v_candidates := ARRAY(SELECT y FROM unnest(ARRAY[v_base]) AS y WHERE y IS NOT NULL);
        v_detail := 'Its deposit request names an event that has been deleted.';
      ELSIF v_cross AND v_path = 'deal' AND v_q_live IS NOT NULL AND v_base <> v_q_live THEN
        -- Its deal is in one event and its enquiry, not the deal's, in
        -- another: a person decides.
        v_reason := 'paths_disagree';
        v_candidates := ARRAY(SELECT y FROM unnest(ARRAY[v_base, v_q_live]) AS y ORDER BY y);
        v_detail := 'Its deal is in one event, and its enquiry in another.';
      ELSIF v_base IS NOT NULL AND v_asked IS NOT NULL AND v_base <> v_asked THEN
        v_reason := 'paths_disagree';
        v_candidates := ARRAY(SELECT y FROM unnest(ARRAY[v_base, v_asked]) AS y ORDER BY y);
        v_detail := format('Its %s is in one event, and its deposit request names another.', v_path);
      ELSIF v_base IS NOT NULL OR v_asked IS NOT NULL THEN
        -- The event of its deal or enquiry, else the one its deposit request
        -- names. One that must have an event is listed when its floor plan is
        -- linked to a live event other than that one. One that need not (it
        -- is over) joins it as history, whatever its plan reaches.
        v_target := coalesce(v_base, v_asked);
        IF v_base IS NULL THEN
          v_path := 'deposit_request';
        END IF;
        IF v_must AND NOT (v_b <@ ARRAY[v_target]) THEN
          v_reason := 'paths_disagree';
          v_candidates := ARRAY(SELECT DISTINCT y FROM unnest(v_b || v_target) AS y ORDER BY y);
          v_detail := CASE v_path
            WHEN 'deposit_request' THEN 'Its deposit request names one event, and its floor plan is linked to another.'
            ELSE format('Its %s is in one event, and its floor plan is linked to another.', v_path)
          END;
          v_target := NULL;
        END IF;
      ELSIF v_must THEN
        IF cardinality(v_b) > 1 THEN
          v_reason := 'reaches_many_events';
          v_candidates := v_b;
          v_detail := format('Its floor plan is linked to %s events.', cardinality(v_b));
        ELSIF cardinality(v_b) = 1 THEN
          v_target := v_b[1];
          v_path := 'plan_link';
        ELSE
          v_make := true;
          v_path := 'new_event';
          v_for_enquiry := v_q_id IS NOT NULL AND v_q_event IS NULL AND v_q_may_become;
        END IF;
      ELSIF this_proposal."status" <> 'draft' AND cardinality(v_b) = 1 THEN
        -- One that need not have an event (it is over) joins its plan's one
        -- live event as history. On this path it is given no event and is not
        -- listed (but under a deal whose link names a deleted event, below),
        -- and a draft made from a plan alone waits until it is sent.
        v_target := v_b[1];
        v_path := 'plan_link';
      ELSE
        CONTINUE proposal_loop;
      END IF;

      -- An event is made last: in a make round, not in phase 1, and in phase 2
      -- for its enquiry when nothing of the enquiry's own is then read to
      -- reach a live event (the rule of step 1, with what its proposals with
      -- no event and its proposals under other deals reach, as the rows
      -- stand: phase 1 has run by then). Otherwise it is left: a later round
      -- or run settles the enquiry first. (A proposal that joins an existing
      -- event does not carry its enquiry: the enquiry's link is written here
      -- only when the event is made for it, and step 1 of the next round
      -- joins the enquiry from all of them.)
      IF v_make THEN
        CONTINUE proposal_loop WHEN v_phase = 1;
        IF NOT v_may_make THEN
          v_held := true;
          CONTINUE proposal_loop;
        END IF;
        IF v_for_enquiry AND NOT v_q_reaches THEN
          EXECUTE proposals_reach INTO v_p USING this_proposal."venue_id", v_q_id, NULL::uuid, sent_proposal_statuses, true;
          v_q_reaches := cardinality(v_p) > 0;
          IF NOT v_q_reaches THEN
            EXECUTE other_deals INTO v_x, v_xu USING this_proposal."venue_id", v_q_id, v_last, v_cycle,
              js_whitespace, non_booking_enquiry_types, closed_enquiry_states;
            v_q_reaches := cardinality(v_x) > 0 OR v_xu;
            v_held := v_held OR v_xu;
          END IF;
        END IF;
        CONTINUE proposal_loop WHEN v_for_enquiry AND v_q_reaches;
      END IF;
      -- (Rule: a deal and its proposals are in one event; as in step 2) the
      -- proposal would be joined, or given an event, while its undeleted
      -- deal's link names another event. A live event of the deal's decided
      -- above (base), so that link names an event that has been deleted: the
      -- proposal is listed instead, and a person decides.
      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN
        v_reason := 'paths_disagree';
        v_candidates := ARRAY(SELECT y FROM unnest(ARRAY[v_target]) AS y WHERE y IS NOT NULL);
        v_detail := 'Its deal is linked to an event that has been deleted.';
        v_target := NULL;
        v_make := false;
        v_for_enquiry := false;
      END IF;

      EXIT WHEN v_locked;
      -- What will be written, and what it was decided from, in the writers'
      -- order: the proposal (still with no event and still as read, its title
      -- with the rest), then its enquiry, when it has one of its venue, FOR NO
      -- KEY UPDATE when the event is made for it, and otherwise FOR SHARE with
      -- its event still as read (so no writer moves the enquiry's link while the
      -- proposal is decided from it, and an event made by the proposal takes
      -- its client's name and occasion from a row it holds); then its deal, of its
      -- venue, FOR SHARE when an event is made (its occasion, when the enquiry
      -- gives none); then its deposit request when it takes the event.
      PERFORM 1 FROM "proposals" p
      WHERE p."id" = this_proposal."id" AND p."event_id" IS NULL AND p."deleted_at" IS NULL
        AND p."status" = this_proposal."status"
        AND p."opportunity_id" IS NOT DISTINCT FROM this_proposal."opportunity_id"
        AND p."enquiry_id" IS NOT DISTINCT FROM this_proposal."enquiry_id"
        AND p."configuration_id" IS NOT DISTINCT FROM this_proposal."configuration_id"
        AND p."title" IS NOT DISTINCT FROM this_proposal."title"
      FOR NO KEY UPDATE SKIP LOCKED;
      CONTINUE proposal_loop WHEN NOT FOUND;
      IF v_for_enquiry THEN
        PERFORM 1 FROM "enquiries" q WHERE q."id" = v_q_id AND q."event_id" IS NULL FOR NO KEY UPDATE SKIP LOCKED;
        CONTINUE proposal_loop WHEN NOT FOUND;
        v_enquiry_locked := v_q_id;
      ELSIF v_q_id IS NOT NULL THEN
        PERFORM 1 FROM "enquiries" q WHERE q."id" = v_q_id AND q."event_id" IS NOT DISTINCT FROM v_q_event FOR SHARE SKIP LOCKED;
        CONTINUE proposal_loop WHEN NOT FOUND;
        v_enquiry_shared := v_q_id;
      END IF;
      IF v_make AND v_deal_id IS NOT NULL THEN
        PERFORM 1 FROM "opportunities" o WHERE o."id" = v_deal_id FOR SHARE SKIP LOCKED;
        CONTINUE proposal_loop WHEN NOT FOUND;
        v_deal_shared := v_deal_id;
      END IF;
      IF v_reason IS NULL AND v_request IS NOT NULL AND v_request_event IS NULL THEN
        PERFORM 1 FROM "proposal_deposit_requests" d
        WHERE d."id" = v_request AND d."event_id" IS NULL AND d."cancelled_at" IS NULL
        FOR NO KEY UPDATE SKIP LOCKED;
        CONTINUE proposal_loop WHEN NOT FOUND;
        v_request_locked := v_request;
      END IF;
      v_locked := true;
    END LOOP;
    -- Decided again under the locks: what it will write must be what it
    -- holds, the enquiry it was decided from too, and an event it makes copies
    -- only from rows it holds.
    CONTINUE WHEN v_for_enquiry AND v_enquiry_locked IS DISTINCT FROM v_q_id;
    CONTINUE WHEN v_reason IS NULL AND v_request IS NOT NULL AND v_request_event IS NULL
      AND v_request_locked IS DISTINCT FROM v_request;
    CONTINUE WHEN v_q_id IS NOT NULL
      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;
    CONTINUE WHEN v_make AND v_deal_id IS NOT NULL AND v_deal_shared IS DISTINCT FROM v_deal_id;

    IF v_reason IS NOT NULL THEN
      INSERT INTO "event_link_reviews" ("venue_id", "subject_kind", "subject_id", "reason", "candidate_event_ids", "detail")
      VALUES (this_proposal."venue_id", 'proposal', this_proposal."id", v_reason, v_candidates, v_detail)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_listed := v_listed + v_rows;
      CONTINUE;
    END IF;
    IF v_make THEN
      -- Named for its enquiry when the enquiry joins it (the proposal then
      -- joins through its enquiry), otherwise by the proposal; its client is
      -- the enquiry's, when it has one; its occasion the enquiry's or the deal's.
      IF v_for_enquiry THEN
        v_name := v_q_name;
        v_path := 'enquiry';
      ELSE
        v_name := this_proposal."title";
      END IF;
      v_client := v_q_name;
      v_type := coalesce(nullif(btrim(v_q_type, js_whitespace), ''), v_deal_type);
      v_fixture := v_q_fixture;
      -- (Rule: an event the join makes; as in step 1.)
      INSERT INTO "events" ("venue_id", "name", "client_name", "event_type", "status", "guest_count", "created_by", "fixture_source")
      VALUES (this_proposal."venue_id",
        CASE WHEN btrim(coalesce(v_name, ''), js_whitespace) = '' OR strpos(v_name, '@') > 0
          THEN 'Event' ELSE left(btrim(v_name, js_whitespace), 200) END,
        CASE WHEN btrim(coalesce(v_client, ''), js_whitespace) = '' OR strpos(v_client, '@') > 0
          THEN NULL ELSE left(btrim(v_client, js_whitespace), 200) END,
        left(nullif(btrim(v_type, js_whitespace), ''), 80), 'draft', 0, NULL, v_fixture)
      RETURNING "id" INTO v_target;
      v_made := v_made || v_target;
      v_events_made := v_events_made + 1;
    ELSE
      PERFORM 1 FROM "events" e WHERE e."id" = v_target AND e."deleted_at" IS NULL FOR KEY SHARE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
    END IF;
    UPDATE "proposals" SET "event_id" = v_target WHERE "id" = this_proposal."id";
    INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
    VALUES (this_proposal."venue_id", 'proposal', this_proposal."id", v_target, v_path, v_make AND NOT v_for_enquiry);
    v_joined := v_joined + 1;
    IF v_for_enquiry THEN
      UPDATE "enquiries" SET "event_id" = v_target WHERE "id" = v_q_id;
      INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
      VALUES (this_proposal."venue_id", 'enquiry', v_q_id, v_target, 'new_event', true);
      v_joined := v_joined + 1;
    END IF;
    -- Its deposit request in force takes the same event when it names none,
    -- recorded with the path its proposal took.
    IF v_request_locked IS NOT NULL THEN
      UPDATE "proposal_deposit_requests" SET "event_id" = v_target WHERE "id" = v_request_locked;
      INSERT INTO "event_link_joins" ("venue_id", "subject_kind", "subject_id", "event_id", "path", "event_made")
      VALUES (this_proposal."venue_id", 'deposit_request', v_request_locked, v_target, v_path, false);
      v_joined := v_joined + 1;
    END IF;
  END LOOP;
  END LOOP;

    EXIT WHEN v_round = 10;
    IF v_joined > v_joined_before THEN
      -- It joined or made something: join again before anything more is made.
      v_may_make := false;
      v_last := false;
      v_cycle := false;
    ELSIF v_held AND NOT v_may_make THEN
      v_may_make := true;
    ELSIF v_held AND NOT v_last THEN
      v_last := true;
    ELSIF v_held AND NOT v_cycle THEN
      v_cycle := true;
    ELSE
      EXIT;
    END IF;
  END LOOP;

  -- 4. Every event made here gets the house's default phases, exactly as 0090
  --    gave the events it made (defaultEventPhaseInputs in @omnitwin/types):
  --    no room, no time, and every evidence field "not checked".
  INSERT INTO "event_phases" (
    "event_id", "template_key", "name", "sort_order", "starts_at", "duration_minutes", "guest_count",
    "ops_tasks_count", "review_gates_count", "density_status", "density_label",
    "staff_conflicts_status", "staff_conflicts_label", "notes"
  )
  SELECT
    n."event_id", p."template_key", p."name", p."sort_order", NULL, p."duration_minutes", NULL,
    0, 0, 'not_checked', 'Density not checked', 'not_checked', 'Staff conflicts not checked', NULL
  FROM unnest(v_made) AS n("event_id")
  CROSS JOIN (VALUES
    ('arrival', 'Arrival', 0, 30),
    ('ceremony', 'Ceremony', 1, 45),
    ('room-flip', 'Room Flip', 2, 45),
    ('dinner', 'Dinner', 3, 90),
    ('speeches', 'Speeches', 4, 30),
    ('bar-queue', 'Bar Queue', 5, 45),
    ('dancing', 'Dancing', 6, 90),
    ('breakdown', 'Breakdown', 7, 45)
  ) AS p("template_key", "name", "sort_order", "duration_minutes");

  "joined" := v_joined;
  "events_made" := v_events_made;
  "listed" := v_listed;
  -- The deals it went on to write or list but left, a row they need being held
  -- by a writer or changed while it read them: no event, not listed, for a
  -- later run.
  "deals_skipped" := (SELECT count(*)::integer FROM "opportunities" o
    WHERE o."id" = ANY (v_deals_tried) AND o."event_id" IS NULL AND o."deleted_at" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "event_link_reviews" l WHERE l."subject_kind" = 'opportunity'
        AND l."subject_id" = o."id" AND l."resolved_at" IS NULL AND l."binding_review_id" IS NULL));
  RETURN NEXT;
END;
$join$;
--> statement-breakpoint

-- 8. The undo of the join -----------------------------------------------------
-- Puts back what the join did, read from its own record (event_link_joins),
-- and leaves what a person has changed since. An operator's tool, run by hand
-- and rarely; nothing calls it. Disable the nightly Event rules workflow
-- first, and run nothing by hand: its next run would join again what was
-- undone.
--
-- An event the join made (the one join row with event_made) goes, with its
-- phases, only when nothing has attached to it since: every join recorded to
-- it still holds; the event is as made (updated_at still its created_at, not
-- deleted); no phase of it has been given a room or a time, or edited; and no
-- row points at it or at one of its phases other than the records joined to
-- it. Every foreign key to events and to event_phases is read from
-- pg_constraint as it runs, so a table added later is covered. An event that
-- may not go is kept WITH its joins: each of its join rows is counted in
-- left_alone and stays in force. Every other join in force, newest first, is
-- undone when its record still names the event it was given (the link is
-- emptied and the row stamped undone_at); one a person has moved is counted in
-- left_alone and left. Last, the open questions the join wrote are deleted;
-- the copies of October's list stay.
--
-- Locks. As the join: no table lock, and never a wait for a row. Each record
-- it will empty is locked FOR NO KEY UPDATE SKIP LOCKED, still naming the
-- recorded event; an event it will delete is taken after its records (the
-- writers' order: bookings, the proposal, the enquiry, the deal, the event)
-- FOR UPDATE SKIP LOCKED, which no row can be attached to while it is held,
-- then its phases FOR UPDATE SKIP LOCKED, and it is decided again under those
-- locks. A row it cannot have at once is left: its join stays in force and is
-- counted in left_alone, so a second run finishes the job. An event a writer
-- is attaching a row to is held by that writer's key share, so it is kept.
--
-- The link trigger lets a link be emptied only while venviewer.undo_event_links
-- is 'on'. The undo sets it for its own transaction and puts back what was
-- there before it returns; when it raises, the (sub)transaction that rolls
-- back puts it back, as it does every setting made in it.
CREATE OR REPLACE FUNCTION "spine_undo_joins"()
  RETURNS TABLE ("emptied" integer, "events_removed" integer, "left_alone" integer)
  LANGUAGE plpgsql
  AS $undo$
DECLARE
  v_prior text := current_setting('venviewer.undo_event_links', true);
  -- Every foreign key to events (but an event's own phases) or to event_phases:
  v_fk_tables text[];   -- the referencing table, quoted
  v_fk_columns text[];  -- its column that names the event's or the phase's id
  v_fk_targets text[];  -- 'event' or 'phase'
  v_fk_kinds text[];    -- the kind of record the join records in that table, or NULL
  v_event uuid;
  v_join record;
  v_joins integer;
  v_held integer;
  v_phases integer;
  v_may_go boolean;
  v_locked boolean;
  v_attached boolean;
  v_i integer;
  v_removable uuid[] := '{}';
  v_emptied integer := 0;
  v_events_removed integer := 0;
  v_left_alone integer := 0;
BEGIN
  PERFORM set_config('venviewer.undo_event_links', 'on', true);

  SELECT coalesce(array_agg(f."tbl" ORDER BY f."ord"), '{}'),
    coalesce(array_agg(f."col" ORDER BY f."ord"), '{}'),
    coalesce(array_agg(f."target" ORDER BY f."ord"), '{}'),
    coalesce(array_agg(f."kind" ORDER BY f."ord"), '{}')
  INTO v_fk_tables, v_fk_columns, v_fk_targets, v_fk_kinds
  FROM (
    SELECT c."conrelid"::regclass::text AS "tbl", a."attname"::text AS "col",
      CASE WHEN c."confrelid"::regclass = '"events"'::regclass THEN 'event' ELSE 'phase' END AS "target",
      CASE c."conrelid"::regclass
        WHEN '"enquiries"'::regclass THEN 'enquiry'
        WHEN '"opportunities"'::regclass THEN 'opportunity'
        WHEN '"proposals"'::regclass THEN 'proposal'
        WHEN '"proposal_deposit_requests"'::regclass THEN 'deposit_request'
      END AS "kind",
      row_number() OVER (ORDER BY c."conname", k."n") AS "ord"
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c."conkey", c."confkey") WITH ORDINALITY AS k("referencing", "referenced", "n")
    JOIN pg_attribute a ON a."attrelid" = c."conrelid" AND a."attnum" = k."referencing"
    JOIN pg_attribute r ON r."attrelid" = c."confrelid" AND r."attnum" = k."referenced" AND r."attname" = 'id'
    WHERE c."contype" = 'f'
      AND c."confrelid"::regclass IN ('"events"'::regclass, '"event_phases"'::regclass)
      -- An event's own phases are judged by what they hold, below.
      AND NOT (c."conrelid"::regclass = '"event_phases"'::regclass AND c."confrelid"::regclass = '"events"'::regclass)
  ) f;

  -- 1. Which events the join made may go. ----------------------------------
  FOR v_event IN
    SELECT DISTINCT j."event_id" FROM "event_link_joins" j
    WHERE j."event_made" AND j."undone_at" IS NULL
    ORDER BY j."event_id"
  LOOP
    v_locked := false;
    LOOP
      -- Decided on a plain read, then again under its locks.
      v_may_go :=
        -- Every join recorded to it still holds.
        NOT EXISTS (SELECT 1 FROM "event_link_joins" j
          WHERE j."event_id" = v_event AND j."undone_at" IS NULL
            AND j."event_id" IS DISTINCT FROM (CASE j."subject_kind"
              WHEN 'enquiry' THEN (SELECT x."event_id" FROM "enquiries" x WHERE x."id" = j."subject_id")
              WHEN 'opportunity' THEN (SELECT x."event_id" FROM "opportunities" x WHERE x."id" = j."subject_id")
              WHEN 'proposal' THEN (SELECT x."event_id" FROM "proposals" x WHERE x."id" = j."subject_id")
              ELSE (SELECT x."event_id" FROM "proposal_deposit_requests" x WHERE x."id" = j."subject_id")
            END))
        -- The event is as the join made it.
        AND EXISTS (SELECT 1 FROM "events" e
          WHERE e."id" = v_event AND e."deleted_at" IS NULL AND e."updated_at" = e."created_at")
        -- No phase of it has been given a room or a time, or edited.
        AND NOT EXISTS (SELECT 1 FROM "event_phases" ph
          WHERE ph."event_id" = v_event
            AND (ph."space_id" IS NOT NULL OR ph."starts_at" IS NOT NULL OR ph."updated_at" <> ph."created_at"));
      -- Nothing else points at it or at one of its phases.
      v_i := 0;
      WHILE v_may_go AND v_i < cardinality(v_fk_tables) LOOP
        v_i := v_i + 1;
        IF v_fk_targets[v_i] = 'phase' THEN
          EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s t WHERE t.%I IN '
              '(SELECT ph."id" FROM "event_phases" ph WHERE ph."event_id" = $1))',
            v_fk_tables[v_i], v_fk_columns[v_i])
          INTO v_attached USING v_event;
        ELSIF v_fk_kinds[v_i] IS NULL THEN
          EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s t WHERE t.%I = $1)', v_fk_tables[v_i], v_fk_columns[v_i])
          INTO v_attached USING v_event;
        ELSE
          -- A table the join records in: its records joined to this event are left out.
          EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s t WHERE t.%I = $1 AND t."id" NOT IN '
              '(SELECT j."subject_id" FROM "event_link_joins" j '
              'WHERE j."event_id" = $1 AND j."undone_at" IS NULL AND j."subject_kind" = $2))',
            v_fk_tables[v_i], v_fk_columns[v_i])
          INTO v_attached USING v_event, v_fk_kinds[v_i];
        END IF;
        v_may_go := NOT v_attached;
      END LOOP;
      EXIT WHEN NOT v_may_go;

      -- Its records, in the writers' order, each still naming it (on the
      -- second pass these are already held, and nothing new can be joined to
      -- the event while it is held).
      v_joins := (SELECT count(*) FROM "event_link_joins" j WHERE j."event_id" = v_event AND j."undone_at" IS NULL);
      v_held :=
        (SELECT count(*) FROM (SELECT 1 FROM "proposals" x
          WHERE x."event_id" = v_event AND x."id" IN (SELECT j."subject_id" FROM "event_link_joins" j
            WHERE j."event_id" = v_event AND j."undone_at" IS NULL AND j."subject_kind" = 'proposal')
          FOR NO KEY UPDATE SKIP LOCKED) s)
        + (SELECT count(*) FROM (SELECT 1 FROM "enquiries" x
          WHERE x."event_id" = v_event AND x."id" IN (SELECT j."subject_id" FROM "event_link_joins" j
            WHERE j."event_id" = v_event AND j."undone_at" IS NULL AND j."subject_kind" = 'enquiry')
          FOR NO KEY UPDATE SKIP LOCKED) s)
        + (SELECT count(*) FROM (SELECT 1 FROM "proposal_deposit_requests" x
          WHERE x."event_id" = v_event AND x."id" IN (SELECT j."subject_id" FROM "event_link_joins" j
            WHERE j."event_id" = v_event AND j."undone_at" IS NULL AND j."subject_kind" = 'deposit_request')
          FOR NO KEY UPDATE SKIP LOCKED) s)
        + (SELECT count(*) FROM (SELECT 1 FROM "opportunities" x
          WHERE x."event_id" = v_event AND x."id" IN (SELECT j."subject_id" FROM "event_link_joins" j
            WHERE j."event_id" = v_event AND j."undone_at" IS NULL AND j."subject_kind" = 'opportunity')
          FOR NO KEY UPDATE SKIP LOCKED) s);
      IF v_held < v_joins THEN
        v_may_go := false;
        EXIT;
      END IF;
      EXIT WHEN v_locked;
      -- Then the event, and then every one of its phases.
      PERFORM 1 FROM "events" e WHERE e."id" = v_event FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN
        v_may_go := false;
        EXIT;
      END IF;
      v_phases := (SELECT count(*) FROM "event_phases" ph WHERE ph."event_id" = v_event);
      IF (SELECT count(*) FROM (SELECT 1 FROM "event_phases" ph WHERE ph."event_id" = v_event
          FOR UPDATE SKIP LOCKED) s) < v_phases THEN
        v_may_go := false;
        EXIT;
      END IF;
      v_locked := true;
    END LOOP;
    IF v_may_go THEN
      v_removable := v_removable || v_event;
    END IF;
  END LOOP;

  -- 2. Every join in force, newest first. ----------------------------------
  FOR v_join IN
    SELECT j."id", j."subject_kind", j."subject_id", j."event_id"
    FROM "event_link_joins" j
    WHERE j."undone_at" IS NULL
    ORDER BY j."joined_at" DESC, j."id"
  LOOP
    -- A join to an event the join made that is kept stays with its event.
    IF v_join."event_id" <> ALL (v_removable) AND EXISTS (SELECT 1 FROM "event_link_joins" m
        WHERE m."event_id" = v_join."event_id" AND m."event_made" AND m."undone_at" IS NULL) THEN
      v_left_alone := v_left_alone + 1;
      CONTINUE;
    END IF;
    -- Its record, still naming the event it was given.
    CASE v_join."subject_kind"
      WHEN 'enquiry' THEN
        PERFORM 1 FROM "enquiries" x WHERE x."id" = v_join."subject_id" AND x."event_id" = v_join."event_id"
        FOR NO KEY UPDATE SKIP LOCKED;
      WHEN 'opportunity' THEN
        PERFORM 1 FROM "opportunities" x WHERE x."id" = v_join."subject_id" AND x."event_id" = v_join."event_id"
        FOR NO KEY UPDATE SKIP LOCKED;
      WHEN 'proposal' THEN
        PERFORM 1 FROM "proposals" x WHERE x."id" = v_join."subject_id" AND x."event_id" = v_join."event_id"
        FOR NO KEY UPDATE SKIP LOCKED;
      ELSE
        PERFORM 1 FROM "proposal_deposit_requests" x WHERE x."id" = v_join."subject_id" AND x."event_id" = v_join."event_id"
        FOR NO KEY UPDATE SKIP LOCKED;
    END CASE;
    IF NOT FOUND THEN
      -- A person moved it, or a writer holds it.
      v_left_alone := v_left_alone + 1;
      CONTINUE;
    END IF;
    CASE v_join."subject_kind"
      WHEN 'enquiry' THEN
        UPDATE "enquiries" SET "event_id" = NULL WHERE "id" = v_join."subject_id";
      WHEN 'opportunity' THEN
        UPDATE "opportunities" SET "event_id" = NULL WHERE "id" = v_join."subject_id";
      WHEN 'proposal' THEN
        UPDATE "proposals" SET "event_id" = NULL WHERE "id" = v_join."subject_id";
      ELSE
        UPDATE "proposal_deposit_requests" SET "event_id" = NULL WHERE "id" = v_join."subject_id";
    END CASE;
    UPDATE "event_link_joins" SET "undone_at" = now() WHERE "id" = v_join."id";
    v_emptied := v_emptied + 1;
  END LOOP;

  -- 3. The events that may go, and their phases with them. ------------------
  DELETE FROM "events" e WHERE e."id" = ANY (v_removable);
  GET DIAGNOSTICS v_events_removed = ROW_COUNT;

  -- 4. The open questions the join wrote; a question a person is answering at
  --    this moment is left to the next run. Copies of October's list stay.
  DELETE FROM "event_link_reviews" v
  WHERE v."id" IN (SELECT l."id" FROM "event_link_reviews" l
    WHERE l."binding_review_id" IS NULL AND l."resolved_at" IS NULL
    FOR UPDATE SKIP LOCKED);

  PERFORM set_config('venviewer.undo_event_links', coalesce(v_prior, ''), true);
  "emptied" := v_emptied;
  "events_removed" := v_events_removed;
  "left_alone" := v_left_alone;
  RETURN NEXT;
END;
$undo$;
--> statement-breakpoint
-- Join what is already there, when that holds the tables for about a second.
-- From the two LOCK statements of step 0 to the COMMIT, which ends the
-- migrator's whole run (every pending migration in one transaction, so later
-- files add to the hold), this release holds proposals, enquiries,
-- opportunities, events and client_accounts in ACCESS EXCLUSIVE, so the
-- application can neither read nor write them, and venues and users in SHARE
-- ROW EXCLUSIVE, so it can read them but not write them. The join is the long
-- part of the hold, so the call first counts what the join would consider
-- (the predicates of its own three loops) and the quotes it would read, and
-- joins only when there are at most 250 records and at most 1,000 quotes
-- (release_quotes_at_most, in the function). The quotes are bounded because
-- an enquiry's worked test reads them by enquiry with no index, once for every
-- left-over enquiry in every round, so they, not the records, set the worst
-- hold. Measured on seeded databases, on a busy machine: the rest of the file
-- about 0.1 s; the counts under 1 ms at the bounds (0.7 microseconds a row);
-- the join at the slowest rate seen on mixed records, 3.8 ms a record (6.2 s
-- for 1,650), so 0.95 s at 250: about 1.05 s in all; the worst shape found at
-- exactly 250 records and 1,000 quotes (a chain that needs all ten rounds
-- beside 215 unanswered enquiries) held the tables between 0.76 s and 0.91 s
-- over seven runs. The bounds do not bound the server's speed. Nor do they
-- bound the size of the tables: the
-- counts, and each round's three loops, read past the rows the counts leave
-- out (draft enquiries, enquiries that ask to book nothing, soft-deleted
-- deals and proposals) where no index spares them; a scan of quotes reads
-- its dead row versions as well as the rows counted; and the rest of the
-- file (its keys, indexes and checks) reads whole tables. Over either bound,
-- the call joins nothing and the hold is the rest of the file and the counts
-- (0.10 s to 0.18 s measured); the nightly's run does the first join, holding
-- rows, not tables. Either way a NOTICE says which, with the count.
SELECT * FROM spine_join_old_records(250);
--> statement-breakpoint

-- The five-second lock limit was for this file alone; anything after it in
-- the same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
