-- The night's close (T-1065, 24 December 2026).
-- 0126. The numbers 0122 to 0125 are promised to changes that may land before or
-- after this one: whichever lands first takes the lowest free number, and a
-- renumber changes this file's name, this line, and the journal entry's tag, idx
-- (the next one after the entry before it) and `when`. Its `when` must be strictly later than the entry
-- before it: drizzle applies a migration only when its `when` is later than the
-- last one applied, so an equal value is skipped.
--
-- What the floor hands on when the building is shut, once for the whole night.
-- A night is a venue's board day (to its boundary hour). It holds when the last
-- guest left and the office's look through it. Each press that closed it is a row
-- of its own: one taken back stays on record, and the unique index over the live
-- ones decides two presses at once. Each thing used, each thing damaged and each
-- note about the building is a row too, with an id made on the device, so the same
-- one sent twice is one, and two people writing at once never overwrite each
-- other. A thing may belong to a booking and a room, or to neither.
--
-- A charge here is a figure the office has decided on, in pence. It bills nobody.
--
-- A photograph is a row of `files` (context night_close, private) named by
-- venue_night_item_photos. The nightly pass deletes one that no item names once it
-- is a day old, and takes one off its item twelve months after the night. A
-- person's erasure takes their name out of the words here, and the photographs off
-- what was written on a booking of theirs. The names of the staff who wrote,
-- closed and reviewed stay as the venue's record, as on a lock-up tick
-- (the owner's decision, 12 November 2026).
--
-- New tables only: nothing existing is read or rewritten. Creating their foreign
-- keys takes SHARE ROW EXCLUSIVE locks on venues, users, bookings, spaces and
-- files, which block writes to those tables. Each is waited for at most ten
-- seconds, then the deploy fails rather than wait longer; once taken they are held
-- until the migration batch commits, moments later.
--
-- Going back is a revert of the code, released like any change, that keeps this
-- file, its journal entry and the tables. Never drop them: the ledger would
-- still say that they were made, so no later release would make them again.
-- Once a night is written, forward only (docs/engineering/night-close.md).

SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE venue_nights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  board_day date NOT NULL,
  last_guest_left_at timestamptz,
  last_guest_said_at timestamptz,
  last_guest_said_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  last_guest_said_by_name varchar(160),
  reviewed_at timestamptz,
  reviewed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by_name varchar(160),
  review_note varchar(1000),
  -- The office changed or took away a thing it had decided on, since it last looked through the night.
  decision_taken_off boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT venue_nights_venue_day UNIQUE (venue_id, board_day),
  -- What a close's and an item's (night_id, venue_id) name: a night of their own venue.
  CONSTRAINT venue_nights_id_venue UNIQUE (id, venue_id),
  CONSTRAINT venue_nights_day CHECK (board_day BETWEEN '2000-01-01' AND '2100-12-31'),
  CONSTRAINT venue_nights_last_guest CHECK (
    (last_guest_left_at IS NULL) = (last_guest_said_at IS NULL)
    AND (last_guest_left_at IS NULL) = (last_guest_said_by_name IS NULL)
    AND (last_guest_said_by_name IS NULL OR btrim(last_guest_said_by_name) <> '')
  ),
  CONSTRAINT venue_nights_review CHECK (
    (reviewed_at IS NULL) = (reviewed_by_name IS NULL)
    AND (reviewed_by_name IS NULL OR btrim(reviewed_by_name) <> '')
    AND (review_note IS NULL OR (reviewed_at IS NOT NULL AND btrim(review_note) <> ''))
  )
);
--> statement-breakpoint
CREATE TABLE venue_night_closes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  night_id uuid NOT NULL,
  -- Made at the press: a replay is the same press.
  press_key uuid NOT NULL,
  -- The person's own moment, and the server's.
  closed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  closed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  closed_by_name varchar(160) NOT NULL,
  undone_at timestamptz,
  undone_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  undone_by_name varchar(160),
  CONSTRAINT venue_night_closes_night FOREIGN KEY (night_id, venue_id) REFERENCES venue_nights(id, venue_id) ON DELETE CASCADE,
  CONSTRAINT venue_night_closes_one_press UNIQUE (venue_id, press_key),
  CONSTRAINT venue_night_closes_closed_by_name CHECK (btrim(closed_by_name) <> ''),
  CONSTRAINT venue_night_closes_undone CHECK (
    (undone_at IS NULL) = (undone_by_name IS NULL) AND (undone_by_name IS NULL OR btrim(undone_by_name) <> '')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX venue_night_closes_live_unique ON venue_night_closes(night_id) WHERE undone_at IS NULL;
--> statement-breakpoint
CREATE TABLE venue_night_items (
  -- Made on the device that wrote it.
  id uuid PRIMARY KEY,
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  night_id uuid NOT NULL,
  kind varchar(10) NOT NULL,
  words varchar(1000) NOT NULL,
  quantity integer,
  booking_id uuid,
  space_id uuid,
  written_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  written_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  written_by_name varchar(160) NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  changed_at timestamptz,
  changed_by_name varchar(160),
  removed_at timestamptz,
  removed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  removed_by_name varchar(160),
  -- What the office decided: a charge in pence, or nothing.
  decided_at timestamptz,
  charge_minor integer,
  charge_note varchar(1000),
  -- Photographs it had were let go: after their year, or with somebody's details.
  photos_gone_at timestamptz,
  CONSTRAINT venue_night_items_id_venue UNIQUE (id, venue_id),
  CONSTRAINT venue_night_items_night FOREIGN KEY (night_id, venue_id) REFERENCES venue_nights(id, venue_id) ON DELETE CASCADE,
  CONSTRAINT venue_night_items_booking FOREIGN KEY (booking_id, venue_id) REFERENCES bookings(id, venue_id) ON DELETE SET NULL (booking_id),
  CONSTRAINT venue_night_items_space FOREIGN KEY (space_id, venue_id) REFERENCES spaces(id, venue_id) ON DELETE SET NULL (space_id),
  CONSTRAINT venue_night_items_kind CHECK (kind IN ('used', 'damage', 'building')),
  CONSTRAINT venue_night_items_words CHECK (btrim(words) <> ''),
  CONSTRAINT venue_night_items_quantity CHECK (quantity IS NULL OR quantity BETWEEN 1 AND 9999),
  CONSTRAINT venue_night_items_revision CHECK (revision >= 1),
  CONSTRAINT venue_night_items_written_by_name CHECK (btrim(written_by_name) <> ''),
  -- Changed with no name: an erasure took somebody's name out of the words.
  CONSTRAINT venue_night_items_changed CHECK (changed_by_name IS NULL OR changed_at IS NOT NULL),
  CONSTRAINT venue_night_items_removed CHECK ((removed_at IS NULL) = (removed_by_name IS NULL)),
  CONSTRAINT venue_night_items_charge CHECK (
    (charge_minor IS NULL OR (decided_at IS NOT NULL AND kind <> 'building' AND charge_minor BETWEEN 1 AND 100000000))
    AND (charge_note IS NULL OR (decided_at IS NOT NULL AND btrim(charge_note) <> ''))
  )
);
--> statement-breakpoint
CREATE INDEX venue_night_items_night_idx ON venue_night_items(night_id, written_at);
--> statement-breakpoint
CREATE INDEX venue_night_items_booking_idx ON venue_night_items(booking_id) WHERE booking_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE venue_night_item_photos (
  -- A photograph is kept with one thing only.
  file_id uuid PRIMARY KEY REFERENCES files(id),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  attached_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT venue_night_item_photos_item FOREIGN KEY (item_id, venue_id) REFERENCES venue_night_items(id, venue_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX venue_night_item_photos_item_idx ON venue_night_item_photos(item_id, sort_order);
--> statement-breakpoint
-- The ten-second limit was for this file alone; anything after it in the same
-- migration run waits as the migrator itself allows.
SET LOCAL lock_timeout TO DEFAULT;
