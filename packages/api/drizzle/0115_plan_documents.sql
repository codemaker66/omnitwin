-- Plan documents, first release: closed (T-926, 21 December 2026).
-- 0115 at journal idx 112, after master's 0114 (venue building checks). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped.
--
-- The first of the two releases of saving a plan as one document
-- (docs/engineering/studio-bridge.md, sections 8.1 and 8.5). It adds what the
-- second release will write to, and stores no plan document: the check on
-- configurations.plan_format admits only 1, a row plan, so no document plan
-- can exist until a later migration widens it.
--
--   configurations.plan_format       1 for a row plan, today's every plan.
--   configurations.removals          a count that goes up each time words are
--                                    taken out of any copy of the plan; a save
--                                    made from a copy read at an older count
--                                    is refused. Starts at 1 on every plan, so
--                                    the count runs from this release.
--   configurations.notes_removed_at  the removals count at the note-keeping
--                                    pass's last removal. Starts at 1 too.
--   plan_documents                   a document plan's stored document, one
--                                    row per plan, gone with the plan. The
--                                    author is a plain reference, as on a
--                                    layout history entry.
--   plan_document_saves              each accepted save's id, so a save sent
--                                    again after a lost answer is answered
--                                    once; one save for each revision of a
--                                    plan. Gone with the plan; deleted by age.
--   history source 'plan_document'   the source a document save's history
--                                    entry names, beside today's three. The
--                                    check is replaced in place under its own
--                                    name, as 0063 did.
--   the row guard                    see the function's own comment below.
--
-- Additive only. Each new column has a constant default, so no row is
-- rewritten and nothing is read or written but the catalogue and the two
-- checks' scans. No existing row is changed.
--
-- Locks. The deploy applies every pending migration in ONE transaction
-- (drizzle-orm's migrator), so each lock below is held until that whole batch
-- commits: ACCESS EXCLUSIVE on configurations (the new columns and their
-- check, which scans the table once) and on configuration_layout_revisions
-- (the history check, which scans it once); SHARE ROW EXCLUSIVE on users (the
-- author's key) and on placed_objects (the guard's triggers). Until then no
-- plan is read or saved. Each statement waits at most five seconds for a lock
-- it cannot have and then fails the deploy, leaving the database as it was,
-- rather than queue every plan behind a long transaction. The limit is reset
-- at the file's end, and each later migration sets its own.
--
-- Like the migrations before it, this file is applied once, by the ledger: a
-- second run of the migrator finds it applied and runs nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "configurations"
  ADD COLUMN "plan_format" integer NOT NULL DEFAULT 1,
  ADD COLUMN "removals" integer NOT NULL DEFAULT 1,
  ADD COLUMN "notes_removed_at" integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT "configurations_plan_format_check" CHECK ("plan_format" IN (1));
--> statement-breakpoint
CREATE TABLE "plan_documents" (
  "configuration_id" uuid PRIMARY KEY REFERENCES "configurations"("id") ON DELETE CASCADE,
  "schema" varchar(40) NOT NULL,
  "document" jsonb NOT NULL,
  "content_digest" varchar(64) NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "plan_documents_content_digest_shape" CHECK ("content_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "plan_document_saves" (
  "configuration_id" uuid NOT NULL REFERENCES "configurations"("id") ON DELETE CASCADE,
  "save_id" uuid NOT NULL,
  "revision" integer NOT NULL,
  "notes_in_id" boolean NOT NULL,
  "saved_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "plan_document_saves_pkey" PRIMARY KEY ("configuration_id", "save_id"),
  CONSTRAINT "plan_document_saves_revision_unique" UNIQUE ("configuration_id", "revision")
);
--> statement-breakpoint
-- The nightly deletion of save records older than thirty days finds them by age.
CREATE INDEX "plan_document_saves_saved_at_idx" ON "plan_document_saves" ("saved_at");
--> statement-breakpoint
ALTER TABLE "configuration_layout_revisions"
  DROP CONSTRAINT "configuration_layout_revisions_source_check",
  ADD CONSTRAINT "configuration_layout_revisions_source_check"
  CHECK ("source" IN ('public_batch', 'authenticated_batch', 'event_architect_candidate', 'plan_document'));
--> statement-breakpoint
-- The row guard (contract 8.5, step 3). A document plan's rows on
-- placed_objects are its document's projection, so only the document writer
-- may write them, and the two services that take words out of them: the
-- note-keeping pass and the erasure service. Any other insert, change or
-- deletion of such a row is refused with SQLSTATE VP001, unless the
-- transaction has declared itself with
--   SELECT set_config('venviewer.plan_rows_writer', 'document' | 'retention' | 'erasure', true)
-- whose last argument makes the declaration end with the transaction. An
-- unset or empty value, or any other value, is no declaration. This is a guard
-- against an older code path, not a permission: any session may declare.
--
-- Why statement triggers that read the statement's own rows, and not row
-- triggers: a save writes up to a thousand rows, and a row trigger would look
-- the plan up once for each of them. Here each statement looks up the plans
-- it touched once, whatever its size. Transition tables are allowed on a
-- trigger of one event only, hence three triggers on one function.
--
-- Each lookup gathers the touched plans' ids into one list first and finds
-- the plans by that list, so for a table of any size that matters it starts
-- from those ids and reaches each plan by its key. (A table of a thousand
-- plans or two is still read whole, in a few tenths of a millisecond.)
-- Written as a join of configurations to the statement's rows it read every
-- plan in the table once a statement was large, and what every save of today
-- pays for the guard then grew with the number of plans.
--
-- A plan that is no longer there passes: its own deletion cascades to its
-- rows after the plan's row has gone, and the preview sweep deletes the plans
-- before their rows. Only a plan whose plan_format is 2 is guarded, and in
-- this release there is none, so every write of today passes as before. An
-- update is judged by the plan the row left and the plan it joined.
-- The refusal names no plan: a public preview is never named in a log by its
-- id, and the server that meets the refusal knows which plan it was writing.
-- TRUNCATE is not guarded; nothing in the API truncates placed_objects.
CREATE FUNCTION "plan_rows_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  document_plans integer;
BEGIN
  IF coalesce(current_setting('venviewer.plan_rows_writer', true), '') IN ('document', 'retention', 'erasure') THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT count(*) INTO document_plans FROM "configurations" AS guarded
      WHERE guarded."plan_format" = 2
        AND guarded."id" = ANY (ARRAY(SELECT DISTINCT touched."configuration_id" FROM plan_rows_new AS touched));
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT count(*) INTO document_plans FROM "configurations" AS guarded
      WHERE guarded."plan_format" = 2
        AND guarded."id" = ANY (ARRAY(
          SELECT touched."configuration_id" FROM plan_rows_old AS touched
          UNION
          SELECT touched."configuration_id" FROM plan_rows_new AS touched
        ));
  ELSE
    SELECT count(*) INTO document_plans FROM "configurations" AS guarded
      WHERE guarded."plan_format" = 2
        AND guarded."id" = ANY (ARRAY(SELECT DISTINCT touched."configuration_id" FROM plan_rows_old AS touched));
  END IF;

  IF document_plans > 0 THEN
    RAISE EXCEPTION 'A document plan''s rows are written only by its declared writers'
      USING ERRCODE = 'VP001',
            HINT = 'The document writer, the note-keeping pass and the erasure service declare themselves with set_config(''venviewer.plan_rows_writer'', ..., true).';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "placed_objects_plan_rows_guard_insert"
AFTER INSERT ON "placed_objects"
REFERENCING NEW TABLE AS plan_rows_new
FOR EACH STATEMENT
EXECUTE FUNCTION "plan_rows_guard"();
--> statement-breakpoint
CREATE TRIGGER "placed_objects_plan_rows_guard_update"
AFTER UPDATE ON "placed_objects"
REFERENCING OLD TABLE AS plan_rows_old NEW TABLE AS plan_rows_new
FOR EACH STATEMENT
EXECUTE FUNCTION "plan_rows_guard"();
--> statement-breakpoint
CREATE TRIGGER "placed_objects_plan_rows_guard_delete"
AFTER DELETE ON "placed_objects"
REFERENCING OLD TABLE AS plan_rows_old
FOR EACH STATEMENT
EXECUTE FUNCTION "plan_rows_guard"();
--> statement-breakpoint
-- The five-second limit was for this file alone; anything after it in the
-- same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
