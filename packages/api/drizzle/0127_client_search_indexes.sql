-- Finding a person: twelve indexes for the client search, the lists of the
-- Clients desk and a client's file.
--
-- 0127 at journal idx 119, after 0121 (plan documents can be stored). A
-- renumber changes this file's name, this line, and the journal entry's tag,
-- idx and `when`. Its `when` must be strictly later than the entry before it:
-- drizzle applies a migration only when its `when` is later than the last one
-- applied, so an equal value is skipped. The numbers 0122 to 0126 are promised
-- to changes with an earlier `when`: if this one lands before any of them, it
-- takes the lowest free number and its `when`, or theirs would be skipped.
--
-- Four look-ups that read a whole table today, for each person asked about:
--
--   configurations.user_id              the layouts of one person: their own
--                                       list, and whether they are a client of
--                                       the venue.
--   enquiries.guest_email               the enquiries under one address, asked
--                                       up to four times for each guest lead
--                                       that is found or listed.
--   opportunities.primary_contact_id    the deals of one person.
--   guest_leads.converted_to_user_id    the guest leads that became an account.
--
-- Each leaves out the rows where its column is empty. Every reader asks for a
-- value (=, IN or ANY), so PostgreSQL knows that no empty row can answer; so do
-- the checks of the three foreign keys among them. A reader that compares
-- lower(guest_email), as an erasure does, is served by none of them.
--
-- Eight word indexes (pg_trgm, there since 0081) on what a person is searched
-- by: names, email addresses, titles, and the digits of a phone. They answer
-- ILIKE and LIKE with a wildcard on both sides, and pg_trgm's own `<%`; the
-- function word_similarity() uses none of them. They hold runs of three
-- characters, so two letters typed alone still read the table. The two phone
-- indexes are on an expression: only a question that writes
-- regexp_replace(phone, '[^0-9]', '', 'g') in exactly these words can use them.
--
-- What it does to the rows of today: nothing. No row, column or rule changes,
-- and no answer: an index only finds the same rows sooner. The release before
-- this one goes on serving meanwhile. The indexes hold no more about a person
-- than their row does, and an entry goes when its row is vacuumed away.
--
-- Locks. The deploy applies every pending migration in ONE transaction
-- (drizzle-orm's migrator), so each lock is held until that whole batch
-- commits: SHARE on the nine tables, taken here together before anything is
-- built. Reads go on; a write to one of them waits until the commit. The whole
-- file took about a second on made-up data of sixty thousand enquiries, and a
-- tenth of a second at six thousand. They are taken together because the API's
-- writes do not all take these tables in one order, and a lock taken between
-- two builds would leave more time to meet one half-way. A request already
-- part-way through them can still hold one the statement waits for and then
-- ask for one it has taken; PostgreSQL ends that by stopping one of the two.
-- If it stops the release, nothing has changed: run it again. Do not release
-- while an erasure or a step of the 24-month pass is running.
--
-- The five seconds below are for each lock, not for each statement. A lock it
-- cannot have in that time fails the deploy, leaving the database as it was,
-- rather than queue every guest's enquiry behind a long transaction. The limit
-- is reset at the file's end.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE "users", "configurations", "enquiries", "guest_leads", "contacts", "contact_points", "client_accounts", "opportunities", "proposals" IN SHARE MODE;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurations_user_idx" ON "configurations" ("user_id") WHERE "user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "enquiries_guest_email_idx" ON "enquiries" ("guest_email") WHERE "guest_email" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_primary_contact_idx" ON "opportunities" ("primary_contact_id") WHERE "primary_contact_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_leads_converted_user_idx" ON "guest_leads" ("converted_to_user_id") WHERE "converted_to_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_search_trgm_idx" ON "users" USING gin (COALESCE("display_name", "name") gin_trgm_ops, "organization_name" gin_trgm_ops, "email" gin_trgm_ops, regexp_replace("phone", '[^0-9]', '', 'g') gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_leads_search_trgm_idx" ON "guest_leads" USING gin ("name" gin_trgm_ops, "email" gin_trgm_ops, regexp_replace("phone", '[^0-9]', '', 'g') gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contacts_search_trgm_idx" ON "contacts" USING gin ("name" gin_trgm_ops, "email" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_points_value_trgm_idx" ON "contact_points" USING gin ("value" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_accounts_name_trgm_idx" ON "client_accounts" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurations_name_trgm_idx" ON "configurations" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_title_trgm_idx" ON "opportunities" USING gin ("title" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proposals_title_trgm_idx" ON "proposals" USING gin ("title" gin_trgm_ops);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
