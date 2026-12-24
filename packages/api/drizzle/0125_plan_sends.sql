-- The record of a plan sent to its venue, and the switch that opens sending (T-1052, 24 December 2026).
-- 0125 at journal idx 119, after 0121 (plan documents can be stored). The
-- numbers 0122 to 0124 are given to others: once they stand below this file
-- its idx moves up behind theirs. A renumber changes this file's name, this
-- line, and the journal entry's tag, idx and `when`. Its `when` must be
-- strictly later than the entry before it: drizzle applies a migration only
-- when its `when` is later than the last one applied, so an equal value is
-- skipped.
--
-- A plan kept as one document (docs/engineering/studio-bridge.md) can be saved
-- since 0121, behind a switch. This adds what sending one to its venue writes
-- (section 6 of the same), and a switch of its own that starts closed. So
-- nothing about any plan changes with this release, and a plan kept as rows is
-- submitted as it always was, and is never in this table.
--
--   plan_sends                   one row for each send, by the key its sender
--                                made for one press. A send that arrives again
--                                after a lost answer finds its row and is
--                                given the first answer: no second version, no
--                                second message to the venue. It holds ids, a
--                                count and a time, and no word of any plan.
--     configuration_id           the plan. Its sends go with it.
--     send_key                   the sender's key.
--     kind                       for the venue to review, or with an enquiry.
--                                Only the first is written yet.
--     revision                   the plan's revision that was sent. The same
--                                key with another one is another send. The
--                                digest the send named is not kept: it covers
--                                the plan's notes, and whoever had it could
--                                try whether a note taken out since had been
--                                the one they guess.
--     snapshot_id                the version that went. While a send names a
--                                version, the version cannot be deleted by
--                                itself; deleting the plan takes both, because
--                                the key is asked at the end of the statement.
--                                It has an index, which that question and the
--                                pruning of old versions both go by.
--     version_created            whether this send made that version, or sent
--                                an unchanged one again.
--     sent_by                    who sent it. A plain key, as the author of a
--                                plan document: the row of an account that is
--                                closed stays, with nobody signed in to it, so
--                                nothing here has to change then.
--     sent_at                    the plan's submitted_at as this send set it.
--                                It has no default, so whoever writes the row
--                                says when.
--   plan_save_switches.send_route
--                                whether a plan document may be sent. Closed,
--                                on the row that is there and by default. An
--                                operator turns it by hand
--                                (src/scripts/set-plan-switches.ts). Whoever
--                                reads it takes a missing row for closed
--                                (src/services/plan-switches.ts), and closing
--                                saving does not close it.
--
-- Safe for the version before it, which goes on serving for some minutes
-- beside it: it names the columns of the switches it reads and writes, never
-- looks at the new table, and submits a plan kept as rows as before. Of a
-- plan kept as a document it could still prune a version that a send names;
-- the key refuses that, and while the switch is closed there is no send. Once
-- it has been opened the API is not rolled back past this release.
--
-- Locks. The deploy applies every pending migration in ONE transaction, so
-- each lock is held until that whole batch commits: ACCESS EXCLUSIVE on the
-- switches' one row, and SHARE ROW EXCLUSIVE on the three tables the new keys
-- point at, which are read as before and not written meanwhile. No row of
-- theirs is read or written here: the new table is empty, so its keys have
-- nothing to check, and the switches have one row. So the time is the wait for
-- the locks and little else.
--
-- They are taken here together, in the order the everyday requests take them,
-- before anything is changed. A save holds its plan's row, reads the switches
-- and writes the plan; making a plan reads them and then writes it; a submit
-- and an approval write the version and then the plan; closing an account, or
-- taking somebody off a venue's team, writes the account and then the plans
-- they leave. Asked for in another order (the keys' own, the plans first),
-- this file would hold the plans and wait for a submit that has written its
-- version and waits for the plans: a deadlock, which PostgreSQL ends by
-- stopping one of the two. Two things write a plan before its versions and can
-- still meet it so: an erasure, and the nightly deletion of abandoned
-- previews. Either stops whole and is asked again (the erasure answers RETRY,
-- the deletion runs the next night), or the release stops with nothing
-- changed: run it again. Do not release while one of them is running.
--
-- The five seconds below are for each lock: it can wait that long for each of
-- the four, while those who want one it already has wait behind it. The plans,
-- which most requests write, are last. A lock it cannot have in that time
-- fails the deploy, leaving the database as it was, rather than queue every
-- plan behind a long transaction. The limit is reset at the file's end, and
-- each later migration sets its own.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE "users", "configuration_sheet_snapshots", "configurations" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE "plan_sends" (
  "configuration_id" uuid NOT NULL REFERENCES "configurations"("id") ON DELETE CASCADE,
  "send_key" uuid NOT NULL,
  "kind" text NOT NULL,
  "revision" integer NOT NULL,
  "snapshot_id" uuid NOT NULL REFERENCES "configuration_sheet_snapshots"("id"),
  "version_created" boolean NOT NULL,
  "sent_by" uuid REFERENCES "users"("id"),
  "sent_at" timestamp with time zone NOT NULL,
  CONSTRAINT "plan_sends_pkey" PRIMARY KEY ("configuration_id", "send_key"),
  CONSTRAINT "plan_sends_kind_check" CHECK ("kind" IN ('review', 'enquiry')),
  CONSTRAINT "plan_sends_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
-- A deletion of versions asks which of them a send names, and so does the pruning.
CREATE INDEX "plan_sends_snapshot_id_idx" ON "plan_sends" ("snapshot_id");
--> statement-breakpoint
ALTER TABLE "plan_save_switches"
  ADD COLUMN "send_route" text NOT NULL DEFAULT 'closed',
  ADD CONSTRAINT "plan_save_switches_send_route_check" CHECK ("send_route" IN ('closed', 'open'));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
