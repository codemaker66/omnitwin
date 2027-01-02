-- Guests' names and needs, kept with a plan, and the switch that opens keeping
-- them (1 January 2027).
-- 0128 at journal idx 125, after 0127. A renumber changes this file's name,
-- this line, and the journal entry's tag, idx and `when`, which must be
-- strictly later than the entry before it: drizzle passes over a migration
-- whose `when` is not.
--
-- Until now the names on a plan's table cards stay on the device they were
-- typed on. This adds where they are kept on the platform
-- (docs/engineering/studio-bridge.md, section 7): beside the plan's document
-- and never in it, because a name has to be able to leave, and a document is
-- known by its content. The switch starts closed, so nothing about any plan
-- changes with this release.
--
--   plan_guests                  one row for each plan that has or had guests
--                                on it. It stays when their names have gone,
--                                and holds no name itself.
--     configuration_id           the plan. The row goes with it.
--     revision                   moves with every save that changes a guest. It
--                                is not the plan's own: typing names and
--                                moving furniture never meet.
--     removals                   moves each time the platform took names away:
--                                after their day, or for somebody who asked. A
--                                save that was made before is refused by it,
--                                so that no device puts a name back.
--     save_ids                   the numbers that browsers gave the saves that
--                                made the last revisions, the newest first, at
--                                most twenty: one for each. A page whose save
--                                had no answer finds here whether it was made,
--                                and so never takes a guest whom a colleague
--                                has since taken out for one who was new, or
--                                the other way round. They say nothing else.
--     changed_at                 when somebody last changed a guest, or took
--                                one out. With no date for the event, the day
--                                on which the names go is counted from it, so
--                                what the platform takes away by itself does
--                                not move it.
--     removal_day, removal_from  the day on which the names were last found to
--                                go, and the first day on which they may go by
--                                it. Where a date that was typed wrong, moved
--                                or taken out makes it another day, the names
--                                stay for a week at least, so that somebody
--                                can see it and put it right.
--     said_event_day, said_instead_of
--                                the event's day as somebody has said it since
--                                the plan went to the venue, when its own date
--                                cannot be changed any more; and the date that
--                                it stands for. It counts for as long as the
--                                plan's own date is still that one.
--     notice_version, notice_at, notice_by
--                                which words the person was shown before the
--                                names were kept, when, and who they are. A
--                                plain key, as the sender's in plan_sends: the
--                                row of an account that is closed stays.
--   plan_guest_cards             one row for each guest: their name and needs
--                                together, so that one never stays without the
--                                other. Both kinds of guest are in this one
--                                table, those who have a seat and those who
--                                wait for one, so that whatever takes a plan's
--                                names away cannot forget one of the two.
--     configuration_id           the plan, by its record above, so that no name
--                                is ever kept without one: the record is what
--                                dates it. The row goes with both.
--     seated                     whether this is the card of a seat.
--     guest_key                  the seat's id for a card, so that a seat has
--                                one; the id that the browser made for a guest
--                                who waits. No key to the plan's pieces: a
--                                card is kept when its chair has gone.
--     table_id                   the table of that seat. Null for who waits.
--     was_table_id, was_seat_id  the seat that a waiting guest lost, if any.
--     guest_name                 one line, or '' for a guest who is only known
--                                by what they need.
--     guest_party                whom a waiting guest came with, or ''.
--     guest_needs                the access and the meal they need, by the
--                                names of the contract. What they can't eat is
--                                health information.
--     listed                     the order in which the plan's guests were
--                                first written down: a queue keeps its order
--                                on every device.
--   plan_save_switches.guests_route
--                                whether guests are kept with a plan. Closed,
--                                on the row that is there and by default. An
--                                operator turns it by hand
--                                (src/scripts/set-plan-switches.ts). Closed,
--                                they are neither saved nor shown; taking them
--                                away goes on whatever it says.
--
-- No index holds a name: who looks for one reads the cards of one venue's
-- plans, which is rare, and an index would be one more copy.
--
-- Safe for the version before it, which goes on serving for some minutes
-- beside it: it names the columns of the switches it reads and writes, and
-- never looks at the new tables. While the switch is closed they are empty.
-- Once it has been opened the API is not rolled back past this release: an
-- older one would show no names, and would take none away when their day comes.
--
-- Locks. The deploy applies every pending migration in ONE transaction, so
-- each lock is held until that whole batch commits: ACCESS EXCLUSIVE on the
-- switches' one row, and SHARE ROW EXCLUSIVE on the two tables the new keys
-- point at, which are read as before and not written meanwhile. They are taken
-- here together, in the order in which the everyday requests take them, before
-- anything is changed, for the reasons that 0124 gives in full. No row of
-- theirs is read or written: the new tables are empty, and the switches have
-- one row. So the time is the wait for the locks and little else. The five
-- seconds are for each of them; past them the release stops with nothing
-- changed, and is run again.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE "users", "configurations" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE "plan_guests" (
  "configuration_id" uuid PRIMARY KEY REFERENCES "configurations"("id") ON DELETE CASCADE,
  "revision" integer NOT NULL,
  "removals" integer NOT NULL DEFAULT 0,
  "save_ids" uuid[] NOT NULL DEFAULT '{}',
  "changed_at" timestamp with time zone NOT NULL,
  "removal_day" date,
  "removal_from" date,
  "said_event_day" date,
  "said_instead_of" date,
  "notice_version" text NOT NULL,
  "notice_at" timestamp with time zone NOT NULL,
  "notice_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "plan_guests_counts_check" CHECK ("revision" >= 1 AND "removals" >= 0 AND cardinality("save_ids") <= "revision"),
  CONSTRAINT "plan_guests_days_check" CHECK (("removal_day" IS NULL) = ("removal_from" IS NULL) AND ("said_event_day" IS NOT NULL OR "said_instead_of" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "plan_guest_cards" (
  "configuration_id" uuid NOT NULL REFERENCES "plan_guests"("configuration_id") ON DELETE CASCADE,
  "seated" boolean NOT NULL,
  "guest_key" uuid NOT NULL,
  "table_id" uuid,
  "was_table_id" uuid,
  "was_seat_id" uuid,
  "guest_name" text NOT NULL,
  "guest_party" text NOT NULL,
  "guest_needs" jsonb NOT NULL,
  "listed" integer NOT NULL,
  CONSTRAINT "plan_guest_cards_pkey" PRIMARY KEY ("configuration_id", "seated", "guest_key"),
  CONSTRAINT "plan_guest_cards_seat_check" CHECK ("seated" = ("table_id" IS NOT NULL)),
  CONSTRAINT "plan_guest_cards_waiting_check" CHECK (("was_table_id" IS NULL) = ("was_seat_id" IS NULL) AND (NOT "seated" OR ("was_seat_id" IS NULL AND "guest_party" = ''))),
  CONSTRAINT "plan_guest_cards_length_check" CHECK (char_length("guest_name") <= 80 AND char_length("guest_party") <= 60),
  CONSTRAINT "plan_guest_cards_needs_check" CHECK (jsonb_typeof("guest_needs") = 'object')
);
--> statement-breakpoint
ALTER TABLE "plan_save_switches"
  ADD COLUMN "guests_route" text NOT NULL DEFAULT 'closed',
  ADD CONSTRAINT "plan_save_switches_guests_route_check" CHECK ("guests_route" IN ('closed', 'open'));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
