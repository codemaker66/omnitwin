-- A marked test venue (T-997, 22 December 2026).
-- 0116 at journal idx 112, straight after 0114: 0115 belongs to another change
-- that was still open when this was written, and nothing here depends on it. A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an earlier or equal value is skipped.
--
-- One venue on the live site may be a test venue: checks of flows that write
-- happen inside it and nowhere else. test_mail_to is the mark and the address
-- in one: a venue is a test venue when it is set, and every email the venue
-- would send goes to that address alone. So a test venue with nowhere to send
-- cannot be stored, and the check allows exactly one plain address: no list,
-- no display name, no space. NULL, which every venue has today, is an ordinary
-- venue. The address is the venue's data: it is never written in the source.
--
-- The mark is decided when the venue is made and never changes: a real venue
-- cannot be turned into a test one (its enquiries would stop reaching anyone),
-- nor a test one into a real one (its made-up records would join the figures).
-- The API has no route that would; the trigger says the same to anything else.
-- A test venue whose address is wrong is deleted and made again.
--
-- push_sends gains one status, not_sent: a notice a test venue would have
-- pushed is recorded and handed to no push service, because a device cannot be
-- redirected to a controlled address as an email can. email_sends already
-- allows not_sent.
--
-- Nothing is rewritten: the new column is NULL in every row. The ALTERs take
-- ACCESS EXCLUSIVE locks on venues and on push_sends, both small tables, held
-- until the migration batch commits, which is moments later. Each lock is
-- waited for at most ten seconds, then the deploy fails rather than wait
-- longer. The release before this one names its columns, so it goes on working
-- on the new table until the new API takes over.

SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TABLE venues ADD COLUMN test_mail_to varchar(255);
--> statement-breakpoint
ALTER TABLE venues ADD CONSTRAINT venues_test_mail_to_check
  CHECK (test_mail_to IS NULL OR test_mail_to ~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$');
--> statement-breakpoint
CREATE FUNCTION venues_test_mark_is_final() RETURNS trigger
  LANGUAGE plpgsql
  AS $final$
BEGIN
  RAISE EXCEPTION 'Whether a venue is a test venue is decided when it is made, and never changes'
    USING ERRCODE = 'restrict_violation';
END;
$final$;
--> statement-breakpoint
CREATE TRIGGER venues_test_mark_final
  BEFORE UPDATE ON venues
  FOR EACH ROW
  WHEN (OLD.test_mail_to IS DISTINCT FROM NEW.test_mail_to)
  EXECUTE FUNCTION venues_test_mark_is_final();
--> statement-breakpoint
ALTER TABLE push_sends DROP CONSTRAINT push_sends_status;
--> statement-breakpoint
ALTER TABLE push_sends ADD CONSTRAINT push_sends_status
  CHECK (status IN ('pending', 'sent', 'failed', 'gone', 'not_sent'));
--> statement-breakpoint
-- The ten-second limit was for this file alone; anything after it in the
-- same migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
