-- Who on the client's side may see an event (T-1155, 27 December 2026).
-- 0130, after 0129. A renumber changes this file's name, this line, and the
-- journal entry's tag, idx and `when`. Its `when` must be strictly later than
-- the entry before it: drizzle applies a migration only when its `when` is
-- later than the last one applied, so an equal value is skipped.
--
-- "event_participants" holds one row for each time a colleague let somebody in
-- to an event: a client, or a planner who works for one. Staff are let in by
-- their venue and their role, and need no row.
--
--   event_id, venue_id the event, held to its own venue.
--   email              the address the colleague wrote, trimmed and in small
--                      letters, as "users"."email" is kept. Whoever proves that
--                      this address is theirs takes the row up.
--   name               what the colleague called them; may be empty.
--   part               client or planner.
--   user_id,           the account that took it up, and when. Empty until then:
--   taken_up_at        the colleague is never told whether an account exists.
--   origin             staff, or migration for the rows made below.
--   added_by, added_at the colleague, and when.
--   removed_at,        when it stopped, and who stopped it; the second is empty
--   removed_by         where an account left, or moved to another address.
--
-- What the database holds by itself, whichever code writes:
--
--   An event has one live row for an address, and one live row for an account.
--   An account and the time it took the row up stand together or not at all,
--   and nobody has removed a row that is not removed.
--
-- The rows made here. Until this release somebody on the client's side saw an
-- event by owning a floor plan that is linked to it, by three rules that did
-- not agree. Everybody who passes the loosest of the three gets a row, taken
-- up, so nobody loses a door: a plan of theirs, not deleted and not a public
-- preview, linked as the event's source, a variant's or an approved
-- snapshot's, on an event that is not deleted. Run again it makes no row that
-- stands already, and none for somebody who was removed since. An account whose
-- address is none can sign in nowhere, and gets none; nor does one that nobody
-- signs in to, which is how a closed account stands: from this release on whoever
-- proves its address later is let in by the venue alone. An event has one live row
-- for an address, where two accounts have the same one but for capital letters.
--
-- Locks. A new table: its keys take a brief lock on "events", "venues" and
-- "users". A lock it cannot have in five seconds fails the deploy, leaving the
-- database as it was. The limit is reset at the file's end. No row of today is
-- changed.
--
-- The release before this one never looks at the table, and lets people in by
-- the plans they own, as it did: somebody let in by a row alone sees nothing
-- there until this release serves again.
--
-- Going back. Once this has run, this file, its journal entry and the table
-- stay, whatever else of the release is taken back: a build whose journal lacks
-- a migration that the database has is refused before it starts
-- (scripts/migrate-before-deploy.ts). Taking the table away is a later
-- migration of its own, and only while no row has the origin "staff": those are
-- the venue's record of whom it let in.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "event_participants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id"),
  "email" varchar(255) NOT NULL,
  "name" varchar(200),
  "part" varchar(20) NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "taken_up_at" timestamp with time zone,
  "origin" varchar(20) NOT NULL DEFAULT 'staff',
  "added_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "added_at" timestamp with time zone NOT NULL DEFAULT now(),
  "removed_at" timestamp with time zone,
  "removed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "event_participants_event_venue_fk"
    FOREIGN KEY ("event_id", "venue_id") REFERENCES "events"("id", "venue_id") ON DELETE CASCADE,
  CONSTRAINT "event_participants_email_shape" CHECK ("email" = lower(btrim("email")) AND "email" LIKE '%_@_%'),
  CONSTRAINT "event_participants_name_shape" CHECK ("name" IS NULL OR btrim("name") <> ''),
  CONSTRAINT "event_participants_part_check" CHECK ("part" IN ('client', 'planner')),
  CONSTRAINT "event_participants_origin_check" CHECK ("origin" IN ('staff', 'migration')),
  CONSTRAINT "event_participants_taken_up_check" CHECK (("user_id" IS NULL) = ("taken_up_at" IS NULL)),
  CONSTRAINT "event_participants_removed_check" CHECK ("removed_by" IS NULL OR "removed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "event_participants_one_address" ON "event_participants" ("event_id", "email") WHERE "removed_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "event_participants_one_account" ON "event_participants" ("event_id", "user_id") WHERE "removed_at" IS NULL AND "user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "event_participants_account_idx" ON "event_participants" ("user_id") WHERE "user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "event_participants_email_idx" ON "event_participants" ("email");
--> statement-breakpoint
INSERT INTO "event_participants" ("event_id", "venue_id", "email", "name", "part", "user_id", "taken_up_at", "origin")
SELECT DISTINCT ON (e."id", lower(btrim(u."email")))
  e."id", e."venue_id", lower(btrim(u."email")), NULLIF(btrim(u."name"), ''), u."role", u."id", now(), 'migration'
FROM "event_configuration_links" l
JOIN "configurations" c ON c."id" = l."configuration_id"
JOIN "events" e ON e."id" = l."event_id"
JOIN "users" u ON u."id" = c."user_id"
WHERE c."is_public_preview" = false
  AND c."deleted_at" IS NULL
  AND e."deleted_at" IS NULL
  AND l."link_type" IN ('source_configuration', 'variant_configuration', 'approved_snapshot_source')
  AND u."role" IN ('client', 'planner')
  AND u."clerk_id" IS NOT NULL
  AND btrim(u."email") LIKE '%_@_%'
  AND NOT EXISTS (SELECT 1 FROM "event_participants" p WHERE p."event_id" = e."id" AND p."user_id" = u."id")
ORDER BY e."id", lower(btrim(u."email")), u."id"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
