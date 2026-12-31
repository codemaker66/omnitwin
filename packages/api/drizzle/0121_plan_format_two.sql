-- Plan documents can be stored, and the two switches that open saving (T-926, 24 December 2026).
-- 0121 at journal idx 118, after master's 0120 (phone enquiries). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped.
--
-- The second of the releases of saving a plan as one document (docs/
-- engineering/studio-bridge.md, sections 8.1 and 8.5). 0115 added what such a
-- plan is kept in and let no plan be one. This lets one be, and keeps the two
-- switches that say when. Both start closed, so nothing about any plan
-- changes with this release: a plan becomes a document plan only through the
-- route the first switch holds, and an operator turns it by hand
-- (src/scripts/set-plan-switches.ts).
--
--   configurations.plan_format   1 for a row plan, 2 for a document plan. The
--                                check is replaced in place under its own
--                                name, as 0115 did for the history's. Every
--                                plan stays 1.
--   plan_document_saves.stands_for
--                                what was stored under a save's id: the id
--                                that is worked out from the plan, the
--                                version the save was made from, the document
--                                received and the sections its sender was not
--                                shown. An id that is sent again is answered
--                                as saved only for that. Nullable and with no
--                                default, so no row is written to add it; no
--                                writer leaves it null.
--   plan_save_switches           one row, and never a second: its key is a
--                                boolean that is true.
--     save_route                 whether a save of a plan document is taken.
--     adoption                   which row plans a save may turn into document
--                                plans: none, the ones named, or any.
--     adoption_plan_ids          the ones named. Plain ids, with no key to
--                                the plans: a plan that is deleted is found
--                                by nobody, whatever this list says.
--     changed_at                 since when they stand as they do.
--     changed_by                 who turned one last, in the operator's own
--                                words. Null until somebody has.
--
-- Whoever reads the switches takes a missing row for closed (src/services/
-- plan-switches.ts), so nothing opens by the row being lost.
--
-- Safe for the version before it, which goes on serving for some minutes
-- beside it: that version writes format 1 only, which the check still
-- admits, refuses a plan of format 2 on every route that writes rows, and
-- never looks at the new table. It writes no record of a save, and its one
-- statement on them deletes them by age. While both switches are closed no
-- plan of format 2 can come to be either.
--
-- Locks. The deploy applies every pending migration in ONE transaction, so
-- each lock is held until that whole batch commits: ACCESS EXCLUSIVE on
-- configurations, for as long as the new check reads the table once, and on
-- plan_document_saves, which is empty and only a deletion reaches. Until
-- then no plan is read or saved. It waits at most five seconds for each lock
-- and then fails the deploy, leaving the database as it was, rather than
-- queue every plan behind a long transaction. The limit is reset at the
-- file's end, and each later migration sets its own.
--
-- From here on a migration that writes pieces' rows also writes the documents
-- they come from, in the same file, and declares itself to the row guard
-- (docs/operations/deploy-flow-current.md); the writers' inventory holds it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "configurations"
  DROP CONSTRAINT "configurations_plan_format_check",
  ADD CONSTRAINT "configurations_plan_format_check" CHECK ("plan_format" IN (1, 2));
--> statement-breakpoint
ALTER TABLE "plan_document_saves"
  ADD COLUMN "stands_for" uuid;
--> statement-breakpoint
CREATE TABLE "plan_save_switches" (
  "id" boolean PRIMARY KEY DEFAULT true,
  "save_route" text NOT NULL DEFAULT 'closed',
  "adoption" text NOT NULL DEFAULT 'closed',
  "adoption_plan_ids" uuid[] NOT NULL DEFAULT '{}',
  "changed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "changed_by" text,
  CONSTRAINT "plan_save_switches_one_row" CHECK ("id"),
  CONSTRAINT "plan_save_switches_save_route_check" CHECK ("save_route" IN ('closed', 'open')),
  CONSTRAINT "plan_save_switches_adoption_check" CHECK ("adoption" IN ('closed', 'named', 'open'))
);
--> statement-breakpoint
INSERT INTO "plan_save_switches" ("id", "save_route", "adoption") VALUES (true, 'closed', 'closed');
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
