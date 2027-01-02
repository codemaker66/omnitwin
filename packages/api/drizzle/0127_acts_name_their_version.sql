-- A layout that is kept for one act of an event says which saved version of the
-- plan it was made from (31 December 2026).
-- 0127 at journal idx 124, after 0126. A renumber changes this file's name,
-- this line, and the journal entry's tag, idx and `when`, which must be
-- strictly later than the entry before it: drizzle passes over a migration
-- whose `when` is not.
--
-- The planner shows, beside a plan, which layout each act goes by, and opens
-- the plan's history at that version (services/plan-acts.ts). Until now the row
-- held the time of the plan's last change and not its version. That time is no
-- proof of one: other changes of the plan move it too.
--
-- Null for every row that stands: which version it was is not known, and none
-- is made up for it. Those rows take no change at all (0063), and get none.
--
-- Safe for the version before it, which goes on serving for some minutes beside
-- it and after a return to it: that one writes its rows without the column. It
-- has to be there before the code that writes it.
--
-- Locks. ACCESS EXCLUSIVE on this one table until the whole batch of pending
-- migrations commits. A column with no default changes no row; the check is
-- held against the rows there are, which have none of it. The five seconds are
-- for the wait; past them the release stops with nothing changed, and is run
-- again.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "phase_layout_snapshots"
  ADD COLUMN "plan_revision" integer
    CONSTRAINT "phase_layout_snapshots_plan_revision_check" CHECK ("plan_revision" >= 1);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
