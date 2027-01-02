-- Where a venue's clients pay by bank transfer (T-NNN, 30 December 2026).
-- 0140 at journal idx 135. It lands after 0139 (whom an invoice is made out
-- to). Its number is provisional. A renumber changes this file's name, this
-- line, and the journal entry's tag, idx and `when`. Its `when` must be
-- strictly later than the entry before it: drizzle applies a migration only
-- when its `when` is later than the last one applied, so an equal value is
-- skipped.
--
-- "venue_pay_to" holds one row for each venue whose administrator has given
-- the details. No row is written here, for any venue.
--
--   account_name, sort_code, account_number
--                the account, as clients read it beside what is due. All three
--                or none; none is a venue that took them away. The two numbers
--                are digits alone, as text, so that a nought in front stays.
--   revision     counts the changes, so that one made over details that
--                somebody changed meanwhile is refused.
--   updated_by, updated_at
--                who changed them last and when. An id without a key, as in
--                "venue_billing_details", so that no change to an account
--                can rewrite it.
--
-- "venue_pay_to_revisions" holds one row for each of those changes, the first
-- and the present one among them, written with the change by the code that makes
-- it (services/pay-to.ts): what stood from then on, or nothing where they were
-- taken away, with who and when. So what a client could read on a day can be
-- said afterwards. It is kept with the venue's payment records, so a row is
-- never changed and never removed: triggers refuse both, and the venue's own row
-- cannot be deleted while it has any.
--
-- What the database holds by itself, whichever code writes: all three or none,
-- a name with a character that can be seen, a sort code of six digits and a
-- number of eight, in both tables alike. Whose account it is, nothing here can
-- tell. A CHECK lets an empty value through, so each is written to answer true
-- or false. What cannot be seen is written out, character by character, so that
-- it does not depend on the server's locale: the white space, the controls, and
-- what Unicode calls ignorable, the same as in packages/types/src/pay-to.ts.
--
-- Locks. Two new tables; their keys take a brief lock on venues. A lock it
-- cannot have in five seconds fails the deploy, leaving the database as it was.
-- The limit is reset at the file's end.
--
-- The release before this one never looks at the tables, and shows no client
-- any bank details.
--
-- Going back. Once this has run, this file, its journal entry and the tables
-- stay, whatever else of the release is taken back: a build whose journal
-- lacks a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts).
--
-- This file is applied once. Run a second time it fails at its first statement
-- after the limit, and changes nothing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "venue_pay_to" (
  "venue_id" uuid PRIMARY KEY NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "account_name" varchar(140),
  "sort_code" varchar(6),
  "account_number" varchar(8),
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "venue_pay_to_whole_check" CHECK (num_nonnulls("account_name", "sort_code", "account_number") IN (0, 3)),
  CONSTRAINT "venue_pay_to_name_check" CHECK (coalesce("account_name" ~ '[^\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F-\u1160\u1680\u17B4-\u17B5\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0000-\U000E0FFF]', true)),
  CONSTRAINT "venue_pay_to_sort_code_check" CHECK (coalesce("sort_code" ~ '^[0-9]{6}$', true)),
  CONSTRAINT "venue_pay_to_account_number_check" CHECK (coalesce("account_number" ~ '^[0-9]{8}$', true)),
  CONSTRAINT "venue_pay_to_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "venue_pay_to_revisions" (
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "revision" integer NOT NULL,
  "account_name" varchar(140),
  "sort_code" varchar(6),
  "account_number" varchar(8),
  "changed_by" uuid NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "venue_pay_to_revisions_pk" PRIMARY KEY ("venue_id", "revision"),
  CONSTRAINT "venue_pay_to_revisions_whole_check" CHECK (num_nonnulls("account_name", "sort_code", "account_number") IN (0, 3)),
  CONSTRAINT "venue_pay_to_revisions_name_check" CHECK (coalesce("account_name" ~ '[^\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F-\u1160\u1680\u17B4-\u17B5\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0000-\U000E0FFF]', true)),
  CONSTRAINT "venue_pay_to_revisions_sort_code_check" CHECK (coalesce("sort_code" ~ '^[0-9]{6}$', true)),
  CONSTRAINT "venue_pay_to_revisions_account_number_check" CHECK (coalesce("account_number" ~ '^[0-9]{8}$', true)),
  CONSTRAINT "venue_pay_to_revisions_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE FUNCTION "venue_pay_to_revisions_deny_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'What stood as a venue''s bank details is never changed or removed'
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "venue_pay_to_revisions_no_change"
  BEFORE UPDATE OR DELETE ON "venue_pay_to_revisions"
  FOR EACH ROW EXECUTE FUNCTION "venue_pay_to_revisions_deny_change"();
--> statement-breakpoint
CREATE TRIGGER "venue_pay_to_revisions_no_truncate"
  BEFORE TRUNCATE ON "venue_pay_to_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "venue_pay_to_revisions_deny_change"();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
