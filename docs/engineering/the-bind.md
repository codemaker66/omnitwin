# The bind: every hold and ink belongs to its event

Event-spine Phase A (the red-teamed upgrade brief's number 1, July's "one thing").
Migration `0090_booking_event_bind`. Phases B (parties) and C (moving a date) are
separate slices and are not built.

## The rule

- A provisional option (`hold`) and a confirmed booking (`ink`) always have an
  event. The database holds it: `bookings_bound_to_event` is
  `CHECK (kind NOT IN ('hold', 'ink') OR event_id IS NOT NULL)`. Interest only
  (`prospect`) and the venue's own blocks (`internal_block`) may stand alone.
- Both foreign keys from `bookings` to `events` are `ON DELETE RESTRICT`
  (`bookings_event_id_fkey`, `bookings_event_venue_fk`). Events are
  soft-deleted through `deleted_at`; no code deletes an event row.
- The event is always at the booking's venue: the composite key
  `(event_id, venue_id)` enforces it, and every writer checks it before writing.

## Who writes, and how

Every writer binds inside the booking's own transaction through
`packages/api/src/services/event-binding.ts`:

| Writer | Path | Joins |
| --- | --- | --- |
| Enquiries desk, "Hold the date" | `holdFromEnquiryCore` (`services/enquiry-hold.ts`, `POST /bookings/from-enquiry`), for an enquiry still open | the enquiry's own event (`enquiries.event_id`, when it names a live event of the venue), else the event the enquiry's other bookings already have, else a new one; it keeps the enquiry's link in step ([the spine](the-spine.md)); the enquiry row is locked, so two holds at once share one event |
| Diary create | `createBookingCore` (REST and `/ws/diary` commands) | the named event (checked to be this venue's), else a new one |
| Diary edit | `updateBookingCore` | may move a booking to another event of its venue; `eventId: null` on a hold or ink is refused (`EVENT_REQUIRED`) |
| Diary transitions | `transitionBookingCore` | interest only made provisional or confirmed takes its enquiry's event or a new one |
| Client's proposed window | `proposeWindowCore` (`services/window-proposals.ts`) | the client's own event, as before |
| Seed, importer, database fixtures | `insertBoundBookings` | as the cores: a named event, the enquiry's (one event per enquiry within a batch), else new; one transaction for the batch |

Joining is never a guess: only by enquiry or by an event someone named. A new
event takes the booking's title, type and times, the enquiry's name as client,
the booking's fixture marker, the parts its occasion starts with, with no room
or time, and headcount 0 (unknown).

Those parts are the shared types' (`defaultEventPhaseInputs`), for the bind and
`POST /events` alike: a wedding has all eight, a dinner no ceremony, a conference
only the arrival and the breakdown. An occasion typed in free, or none, starts as
a conference does. Every event has "arrival" and "breakdown", because the
planner's ribbon and the setup sheet's times find the doors and the clear-down by
those keys. An event keeps the parts it was made with: an occasion changed later
adds none and takes none away.

The switching-day importer must call `insertBoundBookings` (or the cores). The
CHECK refuses anything that skips them, so it is never relaxed for an import.

## The event's status follows its bookings

`deriveEventStatus` in `packages/types/src/event-binding.ts`, re-run by
`syncEventStatus` after every booking write (it locks the event row and then
reads the bookings, so a booking committed meanwhile is always seen). The lock
is `FOR NO KEY UPDATE`: each booking written or moved onto an event holds
`FOR KEY SHARE` on it through the foreign key, and `FOR UPDATE` conflicts with
that, so two writers adding rooms to one event at once (or moving bookings
between two events in opposite directions) would deadlock. Both cases have
Postgres tests.

| Its bookings (deleted rows and house blocks are not evidence) | Its status |
| --- | --- |
| a confirmed booking is live | `confirmed`, or the later step people recorded (`in_planning`, `ready_for_ops`, `executed`, `closed`) |
| only options or interest are live | `draft`, or `proposed` when recorded |
| nothing live; a confirmed booking was cancelled | `cancelled` |
| nothing live; options released, lapsed or lost | `lost` (new status) |
| its last booking was given to another event | `cancelled` when it had been confirmed, `lost` when not; unchanged when it was not confirmed and an open enquiry or a proposal still asks for it |
| no booking at all, and none was given away | unchanged |

`PATCH /events/:id` refuses a status the Diary would change straight back
(`EVENT_STATUS_FOLLOWS_DIARY`), and hours that its live bookings contradict
(`EVENT_TIMES_FOLLOW_DIARY`, with the Diary's own in the answer): from the first
confirmed booking's start to the last one's end, or across the live options
before anything is confirmed. An end is judged where it is given: hours that already
differ can be put right one end at a time. With nothing live the event's hours are its
own.
The Diary calendar no longer paints or checks
the phases of a `lost` or `cancelled` event, so a released competing option's
plan leaves the room. An event that gave its last booking to another one ends the
same way (`statusOfEmptiedEvent`): it may not stay confirmed with nothing on the
Diary. A booking given to it later makes it live again, as `confirmed` or `draft`: a
later step a person had recorded is not brought back.

## The day a layout is for

A client asks for a day (`enquiries.preferred_date`); the Diary books one. A
layout is dated by the live booking that holds its room for its event, never by
the day that was asked for: of several, the first not over yet, and the last one
when all are over (`bookingForSheet` in `services/hallkeeper-sheet-v2-data.ts`).
The setup sheet, the reviews desk and the email that tells the hallkeepers of an
approval (`bookedDayOf` in `routes/configuration-reviews.ts`) all go by it. With
no booking the desk and the email say "Not in the Diary", and give no day.

The sheet and the email share one reading (`resolveTiming`). The desk has its own
(`services/pending-review-facts.ts`), and it gives another answer in three cases:

- The hire starts the evening before, and the event's arrival has a time in this
  room inside the booking. Sheet and email give the day guests come in; the desk
  gives the day the booking starts. Without such a time all three give that one.
- The event is cancelled, lost or deleted and its booking still stands. Sheet and
  email leave it out (`eventsGoingAhead`); the desk still counts it.
- The layout is tied to an event only by a phase it was frozen onto
  (`linkedEventIds`). Sheet and email count that event; the desk does not, and
  says "Not in the Diary" when there is no other.

## The event's numbers

How many guests an event is for is asked three ways, and each is given once, on
the event (`PATCH /events/:id`, `updateEventCore`):

| Number | Column | What it is |
|---|---|---|
| Guaranteed | `headcount_guaranteed` | What the client pays for at least, whoever comes |
| Expected | `guest_count` with `headcount_expected` | The working number, the one every desk shows. The two columns are one number: `guestCount` in a body says the same as `headcountExpected` (what was seen of it stands under `seen.headcountExpected` for both), and a body in which they differ is refused |
| Set for | `headcount_set_for` | What the room is laid for |

None is worked out from another, and nothing holds them to an order: a room may
be laid for more than are expected, and a client may guarantee more than come.
One nobody has given is null (0 in `guest_count`).

A new expected number goes, in the same transaction, to what holds a copy of it
(`services/event-numbers.ts`):

- the event's open or won deal, and its open enquiries (not a draft, nor a
  rejected, withdrawn or archived one);
- the parts of the day that held the event's earlier number. One with a number
  of its own keeps it, and one with none reads the event's.

From then on the enquiry's number is the venue's working number, whoever gave it:
the enquiries desk and the summary of an enquiry read it as the guests, and what
stood there before is kept only in the words of the change.

A number taken away takes nothing from the deal or the client's enquiry; a part
of the day that held it is left with none. A won deal follows the event's
number. A lost or archived deal, and a rejected, withdrawn or archived enquiry,
keep theirs. A layout's count is the layout's own; its setup sheet reads how many
the room is set for from the event ([how](paper-version-check.md#how-many-the-room-is-set-for)).
What was sent or approved is
frozen: `GET /events/:id/numbers`, for the people who may change them, gives the
three numbers, what will follow a new one, and what keeps its own, sent proposals
and approved layouts among them, each with the number it holds, and a proposal
with the number guaranteed as well where it was sent with one. A layout that is
not approved yet keeps its own count too and is not in that answer.

A proposal's price goes by the number guaranteed once there is one
(`guestsPricedFor` in the shared types), and whether a room holds the guests by
the number expected. A version keeps both among its facts as it is saved
(`services/proposal-taken.ts`), and a contract takes them from the version
accepted, so neither follows a later change. The key is absent while nobody has
guaranteed a number, never null: what was saved before it existed keeps its hash.

A change may say what its page showed of the numbers it sets (`seen`). One a
colleague has set to something else since is refused with 409
`EVENT_NUMBERS_CHANGED_SINCE_SEEN` and all three as they stand, and nothing is
written. A change to any of the three goes on the floor's list to acknowledge,
with what took the same number and what a copy said when it was another. The same
press again writes nothing. Where only a copy was apart, it is put right and
recorded, and nobody is asked again.

Who else has to know the numbers is the venue's to say, in Venue settings
(`venue_numbers_told`, saved over the revision the page showed): the names of at
most twelve departments, none until it names one. A department is a name and no
account. Nothing is sent to it: a member of staff tells it, and presses "They
know" on the event's own day (`services/numbers-seen.ts`, one row of
`event_numbers_told` a press).

- A department knows what it was last told and nobody took back. Told 120, then
  the event has 130 and nobody told it, then 120 again: it knows. Told 130 in
  between, it is asked again.
- The three numbers are told as one. Other hours ask nobody, and neither does a
  change to a part of the day with a number of its own.
- A press is written for the numbers that stood on the page. It holds the event's
  row, as a change of the numbers does, so one comes after the other: a press that
  meets another number is kept for the old one, and its answer says which stand
  now. It writes nothing where a colleague has since said that the department knows
  the ones that stand: their word would be hidden by an older one. "Since" goes by
  the word that the page had beside the department, which the press names (`over`),
  and never by the numbers alone: 120, then 152, then 120 again, and a word from
  before the 152 fits once more, though the kitchen has just been told 152. Two
  presses for one department and the same numbers are one row.
- Several presses go out one after another, in the order they were made. They wait in
  `packages/web/src/lib/press-line.ts`, by the person and the event, and not on the
  page: they go on once the person is at another page, and the page that is opened
  next knows of them. One that waits is sent only under the sign-in of whoever made
  it: it stands still while their access is checked, and is not sent once somebody
  else is signed in. The browser asks before the page is closed over one, and Sign Out
  asks too (`proposals/sign-out-words.tsx`).
- The page keeps how each row stood when the person last had it before them, and which
  numbers have stood there since. A press after somebody else's change asks what is
  meant (`asked-first.ts`): which number the department was told, the new one or one
  of those before, or whether a word that came meanwhile is to be taken back. A number
  that came and went can be named there too. Nothing is asked where nothing has changed
  since, nor of a number that they gave there themselves.
- An event is over once it has taken place, was closed, or will not be, and once its
  end has passed; without an end, a day after it began (`isOver`). Nobody is asked
  about it then, on its page or on the first screen, and a press is refused with 409
  `NUMBERS_NOT_ASKED`. What was said is still read.
- With the last number taken away, whoever was last told one has to hear that there
  is none any more (`stillToTell`). That is told and written down as a number is, in a
  row that holds none. Whoever was never told one has nothing to hear.
- The answer to a Save names the departments as they stand with it, not as they stood
  when the form was opened. An API from before that leaves them out, and the form goes
  by its own reading.
- No row is changed or deleted: a wrong press is taken back by another row, once.
  A department taken off the list keeps its rows, and has them again under the
  same name in any case and spacing.
- The floor's line beside them is read from the change and its first
  acknowledgement. Nothing is written for the floor there.
- The first screen counts the events that are going ahead, up to the end of the
  seventh day from today on the venue's clock, whose numbers a named department
  has yet to be told (`GET /events/numbers-to-pass-on`), and opens the soonest. One
  without an end is counted until it begins.
- The event's day reads all of it again once a minute while somebody looks at it.
  What is said of a press is shown only while the numbers and that department's last
  word are the ones it was said of. After a press with no answer the next reading
  says what became of it: on record, not on record, or that nobody can tell from here,
  because the department is off the list or somebody has said something newer
  (`foundOf` in `numbers-seen-words.ts`).
- Everybody who works the venue's floor reads and presses; its administrators and
  managers name the departments. A seller is told nothing of an event, and reads the
  list itself, as everybody does who reads the Diary. A client, a caterer with a pass
  and an outside planner are told none of it. `said_by_kind` has a second value, for a
  supplier who says so by their own pass. Nothing writes it yet.

The numbers are changed where they are read: on the deal, the enquiry, the
booking's drawer in the Diary and the event's own day, all with the one form in
`packages/web/src/components/shared/guest-numbers/`. It is offered to the people
the API lets change an event, and says before a Save what will follow and what
keeps its own, and names the departments that somebody then has to tell. After that
Save the form leads to the event's day, where they are marked as told, in a tab of its
own; on that page itself it does not. Where the deal or an enquiry says another number than the event,
the form says both, and a Save sends the event's own number with the rest, which
puts the copy right. A page that places it hands over the number it shows and is told
the event's, and a reading that fails does not bring the old number back. The
deals' and the enquiries desk put a number just given on every copy they draw.
The booking's drawer keeps it over the board's last copy until the board has
read that booking again, also while the board shows other dates
(`useGuestsShown`). The event's own day reads its board every ten seconds, so
there only a reading that set out after the number was given takes its place
(`showGuests` in `EventDayOpsPage.tsx`).

The enquiries (lower id first) and the deal are held before the event, all `FOR
NO KEY UPDATE`: the [order](the-spine.md#the-lock-rules-later-stages-keep) every
writer keeps.

## Migration 0090 on existing rows

One transaction, five-second lock limit, re-runnable without change:
`lost` joins the status check; every hold or ink without an event joins its
enquiry's event or gets one per group (one enquiry's bookings together); every
event the Diary speaks for takes its derived status; then the RESTRICT keys and
the CHECK. Nothing is deleted. A group of only deleted bookings gets a deleted
event.

Deploying it: Railway's pre-deploy step runs 0090 while the previous API
container still serves. From the moment 0090 commits until the new container
takes over, the old code's unbound writes (a hold made from an enquiry, a Diary
hold or ink with no event, interest made provisional) are refused by the CHECK
and write nothing: an integrity error, or a server error for the transition.
They succeed again once the new container is live, so deploy at a quiet time.
The migration takes `SHARE ROW EXCLUSIVE` on both tables and later
`ACCESS EXCLUSIVE` for its `ALTER TABLE`s; a request holding a read lock and
then writing can deadlock with that upgrade, and Postgres then aborts one
side: the request (one failed write) or the migration (the deploy fails, the
old container keeps serving, and the deploy can be run again).

`event_binding_reviews` lists what a person should look at: a booking whose
enquiry was already split across events (`enquiry_events_differ`), a new event
that may be the same occasion as another booking's (`possibly_same_event`:
same title, same venue, within twelve hours; the seed's demo rows are left
out), and every existing event whose status changed, with the status it had
(`event_status_derived`). It is written once by the migration and read by SQL.

## Checks

- `packages/types/src/__tests__/event-binding.test.ts`: the table row by row,
  every combination of up to three bookings and every prior status, and 2,000
  seeded walks of the real transition matrix.
- `packages/api/src/__tests__/booking-event-bind-postgres.test.ts` (platform
  database gate): the CHECK and RESTRICT, every writer, two holds from one
  enquiry at once, a release racing a confirmation and two releases at once,
  two writers adding rooms to one event at once, two bookings moved between
  two events in opposite directions at once,
  a released option's phases leaving the calendar, an event that gives its last
  booking away ending with them, and living again when one comes back, the Diary's time on the
  hallkeeper's sheet, and 0090 run by the real migrator over a database written
  before it (backfill, review list, the SQL statuses checked against
  `deriveEventStatus` over every prior status and booking mix, and a replay
  that changes nothing).
- `packages/types/src/__tests__/event-numbers.test.ts` and
  `packages/api/src/__tests__/event-mutations-postgres.test.ts` (platform
  database gate): the three numbers, what follows and what does not, two people
  at once, a deal closed and an enquiry gone while the change waits, the same
  press twice, and that a booking being written onto the event is not waited for.
- `packages/types/src/__tests__/numbers-seen.test.ts`: what a department knows, and
  how far ahead the first screen looks, both clock changes among it.
  `numbers-seen-over.test.ts`: when an event is over.
  `numbers-seen-postgres.test.ts` (platform database gate): the list, a press, two
  at once, a press and a change of the number in both orders, a number that came and
  went, taking back, who may, and what the first screen counts. `numbers-seen-table-postgres.test.ts`: what the
  database refuses by itself; `numbers-seen-migration.test.ts`: that the migration
  says so, and names no department for any venue. The journey of job 12 walks it.
- `packages/api/src/__tests__/booking-event-bind.test.ts`: that the Drizzle
  schema declares the rule and both RESTRICT keys; the reader of the two counts;
  what the bind names a new event from.
- Production (read only without `--join`):
  `pnpm --filter @omnitwin/api exec tsx src/scripts/check-booking-event-bind.ts`
  prints `unboundBookings`, `contradictingEvents` (both must be 0) and the
  review list's size by reason, beside the spine's nine counts. Since the
  spine's links it runs every night with `--join`, and by hand: see
  [the spine's links](the-spine.md#where-it-runs).

## Not in this slice

Proposals, deals and enquiries can now carry their event too; the links stay
nullable and their count may read above zero until a later stage tightens them:
see [the spine's links](the-spine.md).

The "join which event?" question for a second hold that may be the same
occasion under a different enquiry; showing lost events and their reasons in
the pipeline; whether the Day Board should hide live holds (it shows them as
options today); event-owned door schedule and dietary reads, which wait for a
versioned sheet hash. See the session note for 17 October 2026.
