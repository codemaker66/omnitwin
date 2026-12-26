-- Replies to an enquiry, sent from the desk (T-1025).
-- 0125. Its `when` in the journal is strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal or earlier value is skipped.
--
-- A row is one letter a member of the venue's team sent an enquirer: who sent
-- it, to which address, its subject and its words, and the key of the press that
-- sent it, so that one press is one letter however often it is sent again. It is
-- written before the letter is handed to the email service. Whether it went is
-- not kept here: that is the row of email_sends whose key is
-- 'enquiry-reply:<enquiry>:<reply>', the one place that knows.
--
-- What it keeps about people: a client's address and what the venue wrote to
-- them. It goes when its enquiry goes (ON DELETE CASCADE), so an erasure and the
-- 24-month pass, which delete enquiries, take the letters with them, and the
-- erasure finds their email_sends rows by the enquiry's id in the key. A person
-- merged into another keeps their enquiries, and so their letters. When whoever
-- sent it leaves and their account is deleted, the letter stays and names nobody.
--
-- What it does to today's rows: nothing. It makes one new table. Making its
-- foreign keys takes SHARE ROW EXCLUSIVE locks on enquiries, venues and users,
-- which block writes to those tables. Each is waited for at most five seconds,
-- then the deploy fails, with nothing changed, rather than wait longer; once
-- taken they are held until the migration batch commits, moments later.
--
-- Going back is a revert of the code, released like any change, that keeps this
-- file, its journal entry and the table. Never drop it: the ledger would still
-- say that it was made, so no later release would make it again, and it holds
-- what the venue wrote to people.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE enquiry_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id uuid NOT NULL,
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  sent_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  to_address text NOT NULL,
  subject varchar(200) NOT NULL,
  body text NOT NULL,
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The letter is the enquiry's own venue's, and goes when the enquiry goes.
  CONSTRAINT enquiry_replies_enquiry_venue_fk FOREIGN KEY (enquiry_id, venue_id) REFERENCES enquiries(id, venue_id) ON DELETE CASCADE,
  -- One press, one letter.
  CONSTRAINT enquiry_replies_press UNIQUE (venue_id, client_key),
  CONSTRAINT enquiry_replies_whole CHECK (btrim(to_address) <> '' AND btrim(subject) <> '' AND btrim(body) <> '')
);
--> statement-breakpoint
CREATE INDEX enquiry_replies_enquiry_idx ON enquiry_replies(enquiry_id, created_at);
--> statement-breakpoint
-- How many a venue has sent in the last hour.
CREATE INDEX enquiry_replies_venue_created_idx ON enquiry_replies(venue_id, created_at);
--> statement-breakpoint
-- The five-second limit was for this file alone; anything after it in the same
-- migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
