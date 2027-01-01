-- An earlier version of a plan that was brought back is kept in the plan's
-- history as one (28 December 2026).
-- 0126 at journal idx 123, after 0125. A renumber changes this file's name,
-- this line, and the journal entry's tag, idx and `when`, which must be
-- strictly later than the entry before it: drizzle passes over a migration
-- whose `when` is not.
--
-- Whoever a plan belongs to, and its venue, can look at the versions that were
-- saved before and bring one back (services/plan-earlier.ts). That is a save of
-- its own, and its row in the history says so by its source,
-- 'plan_document_back': the list tells it from the saves around it by that
-- column, and does not open every version's whole document to find out. The
-- check of sources is replaced under its own name, in one statement, and its
-- list is the list before (0115_plan_documents.sql) with this one more.
--
-- Safe for the version before it, which goes on serving for some minutes beside
-- it and after a return to it: that one writes the sources it always wrote, and
-- a row it does not know the source of is left out where it reads by source. It
-- has to be there before the code that writes the new one: without it nothing
-- can be brought back.
--
-- Locks. ACCESS EXCLUSIVE on this one table until the whole batch of pending
-- migrations commits. The rows there are pass the longer list as they passed
-- the shorter one; one reading of them shows it, and of their payloads, which
-- are kept apart, it reads none. The five seconds are for the wait; past them
-- the release stops with nothing changed, and is run again.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "configuration_layout_revisions"
  DROP CONSTRAINT "configuration_layout_revisions_source_check",
  ADD CONSTRAINT "configuration_layout_revisions_source_check"
    CHECK ("source" IN ('public_batch', 'authenticated_batch', 'event_architect_candidate', 'plan_document', 'plan_document_back'));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
