-- A phone enquiry, kept (T-1024, 23 December 2026).
-- 0120 at journal idx 117, after 0119 (notes kept where they belong). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped.
--
-- Somebody rings the venue, and a member of the office writes the call down.
-- Until now an enquiry had to have an email, which a caller often does not
-- give, so a call was kept on paper or not at all.
--
--   enquiries.email              may be empty now. A guest's own form still
--                                has to give one: that rule is the form's
--                                (GuestEnquirySchema), and the staff route is
--                                the only writer that leaves it out.
--   enquiries_reachable_check    in its place: every enquiry holds an email or
--                                a phone number, and a blank counts as
--                                neither, so nobody is kept whom the venue
--                                cannot answer.
--   enquiries.logged_by_user_id  who wrote the call down. Empty for what
--                                guests send themselves. Kept as the status
--                                history keeps its author; when that account
--                                is deleted the enquiry stays and names nobody.
--   enquiries.idempotency_key    the press that logged it, so a second one
--                                after a lost answer finds the first. It takes
--                                the shape supplier arrivals gave theirs.
--
-- A caller who gives neither a name nor an email is filed under the number
-- they rang from, so that number is in enquiries.name. An event's name is read
-- on the client's page, the hallkeeper's sheet and supplier passes, and it is
-- never the number: the writers leave it out (titleWithoutCallersNumber in
-- services/enquiry-contact.ts), and so must the night's join of old records,
-- which names an event it makes, and that event's client, by the enquiry's
-- name:
--
--   enquiry_named_by_its_number  whether an enquiry's name is only its own
--                                phone number: isPhoneNumberAlone in
--                                services/enquiry-contact.ts, step for step.
--   spine_join_old_records       (0117) reads an enquiry's name in three
--                                places, one for each step that can make an
--                                event for it. Each now reads none where the
--                                name is only the number, and the join names an
--                                event with none "Event" and gives it no
--                                client, as it does for an email address.
--                                Nothing else of the function changes: it is
--                                taken as it stands in the database, those
--                                three reads are put in the place of the old
--                                ones, and anything but exactly three of them
--                                fails the deploy and leaves the database as
--                                it was. So its newest text is 0117's with
--                                this, and a later migration that replaces the
--                                function keeps the three reads
--                                (event-spine-invariant-postgres.test.ts).
--
-- What it does to the rows of today: nothing. No row is rewritten: both new
-- columns are empty in every one, and dropping NOT NULL changes the catalogue
-- alone. The check cannot refuse a row of today: every one has an email (the
-- column has been NOT NULL since the table was made), and every writer there
-- has been has read it with the address check, which takes no blank. Were one
-- there all the same, the check would fail the deploy and leave the database
-- as it was, rather than keep a row nobody can answer.
--
-- The release before this one goes on serving until the new one is up. It
-- writes an email on every enquiry it makes, so nothing it does is refused.
--
-- Locks. The deploy applies every pending migration in ONE transaction
-- (drizzle-orm's migrator), so each lock is held until that whole batch
-- commits: ACCESS EXCLUSIVE on enquiries (the columns, the check's one scan
-- and the index's build, on a table of a few thousand rows at most) and SHARE
-- ROW EXCLUSIVE on users (the new key). NOT VALID and a later VALIDATE would
-- save nothing here: inside one transaction the first lock is held to the end
-- all the same. Each statement waits at most five seconds for a lock it
-- cannot have and then fails the deploy, rather than queue every guest's
-- enquiry behind a long transaction. The limit is reset at the file's end.
-- Replacing the join's function locks no table; a night's run already going
-- finishes with the text it began with.
--
-- Like the migrations before it, this file is applied once, by the ledger.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "enquiries"
  ALTER COLUMN "email" DROP NOT NULL,
  ADD COLUMN "logged_by_user_id" uuid,
  ADD COLUMN "idempotency_key" uuid,
  ADD CONSTRAINT "enquiries_logged_by_user_fk" FOREIGN KEY ("logged_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "enquiries_reachable_check"
    CHECK (btrim(coalesce("email", '')) <> '' OR btrim(coalesce("guest_phone", '')) <> '');
--> statement-breakpoint
CREATE UNIQUE INDEX "enquiries_idempotency_idx" ON "enquiries" ("venue_id", "idempotency_key");
--> statement-breakpoint
-- The number as it was written down ("0141 552 2418 ext 4"), or the same number
-- however it is spaced. False, never null, when either is missing.
CREATE FUNCTION "enquiry_named_by_its_number"("name" text, "phone" text) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  AS $$ SELECT coalesce(
    people_normalise_phone("phone") IS NOT NULL
    AND (people_trim("name") = people_trim("phone")
      OR (people_trim("name") ~ '^[-+0-9().[:space:]]+$' AND people_normalise_phone("name") = people_normalise_phone("phone"))),
    false) $$;
--> statement-breakpoint
DO $patch$
DECLARE
  body text := pg_get_functiondef('"spine_join_old_records"(integer)'::regprocedure);
  the_name CONSTANT text := 'q."name"';
  no_number CONSTANT text := 'CASE WHEN "enquiry_named_by_its_number"(q."name", q."guest_phone") THEN NULL ELSE q."name" END';
  found integer := (length(body) - length(replace(body, the_name, ''))) / length(the_name);
BEGIN
  IF found <> 3 THEN
    RAISE EXCEPTION 'spine_join_old_records() reads an enquiry''s name in % places, and this migration knows three', found;
  END IF;
  EXECUTE replace(body, the_name, no_number);
END
$patch$;
--> statement-breakpoint
-- The five-second limit was for this file alone; anything after it in the
-- same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
