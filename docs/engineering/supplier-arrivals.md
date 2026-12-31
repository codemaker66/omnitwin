# Supplier arrivals on the Day Board

Who comes to the building for a booking, when, and at which door (T-692). The
office enters an arrival against one of its bookings; the floor marks each
supplier arrived and gone from the booking's panel; today's sentence names who
is late at the door and who is due within the hour. A supplier pass (see
[Supplier passes](supplier-passes.md)) stays what the supplier is sent; an
arrival is the floor's record of the door.

## Where it lives

| Part | Code |
| --- | --- |
| Contracts, limits and retention | `packages/types/src/supplier-arrivals.ts` (`SupplierArrivalSchema`, the strict create and update schemas, `SUPPLIER_ARRIVAL_RETENTION`) |
| Tables | the migration tagged `booking_supplier_arrivals` in `packages/api/drizzle/`, which follows #361's `floor_change_move_places` (both numbered at their slot on 7 December: 0112, then this one 0113) (`booking_supplier_arrivals`, `booking_supplier_arrival_events`) |
| Routes | `packages/api/src/routes/supplier-arrivals.ts` (`/venues/:venueId/supplier-arrivals`; the floor's read takes a day, `?from=&to=`, or one booking, `?bookingId=`) |
| Rules | `packages/api/src/services/supplier-arrivals.ts` (the move rule: `plannedAfterMove`) |
| Retention pass | `packages/api/src/services/supplier-arrival-retention.ts`, run by `scripts/run-cleanup.ts` and `POST /admin/cleanup`; dry run at `POST /admin/retention/supplier-contacts` |
| Board | `packages/web/src/pages/hallkeeper/DayBoardSuppliers.tsx`, `lib/use-supplier-arrivals.ts`, `lib/supplier-times.ts`, `lib/supplier-notices.ts` |
| Event-day board (`/ops/events/<id>`) | `listEventArrivals` in `services/supplier-arrivals.ts`, said by `supplierArrivalLine` in `services/event-day-ops.ts`: read only, the arrivals of the event's own bookings, with no contact or note, and no marking there |
| Proof | `packages/api/src/__tests__/supplier-arrivals-postgres.test.ts` (on PostgreSQL), `supplier-arrivals-move.test.ts` (the move rule), `event-day-ops.test.ts` (the event-day board's words) |

## Rules the code holds

- **Who.** The floor reads (`canManageVenue`) and marks the door
  (`canRecordObservation`); the office plans (`canAdministerVenue`). Every
  read and write is scoped by venue, and the composite key onto
  `bookings(id, venue_id)` keeps any writer from filing one venue's supplier
  under another venue's booking. The wall reads none: it shows no contacts.
  The event-day board reads its event's arrivals behind the same
  `canManageVenue`, which its route checks for the event's venue, and leaves
  out what the next rule leaves out. It never reads their contact or note:
  those are shown on the Day Board alone.
- **Off the Diary.** A booking deleted, or released, expired, cancelled or
  lost (`isLiveBooking`), takes its suppliers off the floor's read and steps,
  and the office adds and changes none (409 `BOOKING_NOT_ACTIVE`). So does a
  booking of interest only (kind `prospect`, which the board never shows:
  `isBoardWorthy`), and the office is told so (409 `BOOKING_INTEREST_ONLY`).
  A supplier marked in and not out stays, whatever became of the booking:
  still in the floor's read, still marked gone, and that Gone can be taken
  back, because lock-up must know who is in the building. Their arrival is
  not taken back off the Diary; Gone records when they left. (In this release
  the board itself shows them only where their booking has a slot: see
  Limits.)
- **Serialised with the Diary.** An add or change holds the booking `FOR
  SHARE` while it is judged and written. A Diary move or exit (`FOR UPDATE`)
  goes wholly before or after it, so an add that waited is judged against
  where the move left the booking, and a change that waited is refused as made
  from an older copy when the move moved its supplier. A change of the
  booking's times by the Diary or by a proposer moves the planned times of the
  arrivals nobody has marked in, in its own transaction (below). Every write
  takes the booking before the arrival, as a move does: the floor's taps and
  the office's removal hold it `FOR KEY SHARE` first (`holdBookingOf`), so one
  made during a move waits for it rather than deadlocking with it.
- **When the booking's times change** (`plannedAfterMove`; Blake, 7 December
  2026). A supplier's time is an appointment the office agreed with them, not
  a phase of the booking: a booking moved carries its suppliers with it, and
  a change of its length moves none of them. The Diary's edits
  (`updateBookingCore`) and a proposer moving their own proposed time
  (`proposeWindowCore`; accepting a proposal changes no times and moves
  nothing) apply one rule:
  - *The move.* However far the start and the end both move the same way
    (the lesser of the two; nothing when they move in opposite directions or
    one stays), every arrival moves too. A booking moved whole, start and end
    by the same time and whatever its room, carries every supplier with it,
    keeping their place beside it. A move and a change of length made
    together carry each supplier by the move alone: a booking put a week
    later and starting an hour later still moves everyone the week.
  - *Across a change of the clocks.* Every supplier of a booking moves by
    one amount, so each keeps their place beside the booking's start, in
    hours. When the start and end move by the same hours (a drag on the
    Diary board, which keeps the length in hours, or the same times on
    another night when no change of the clocks falls inside the booking),
    that is the move. When they move alike only on the venue's clock (a
    booking running through the night the clocks change, such as a wedding
    from 14:00 to 01:30 on the night they go back, moved in the drawer to the
    same times on another night), the booking moved whole on the clock, and
    the move is the start's. A supplier with a change of the clocks between
    them and the booking's start, before or after the move (the 02:30
    collection after the clocks went back that night), reads an hour off on
    the clock; the office changes them. No rule that moved some suppliers an
    hour more than others could also put every one of them back exactly when
    the move is undone.
  - *The change of length*, what an edge does beyond that move, moves no one.
    So when the office opens the room from 10:00 instead of 14:00 for the
    decorating, the florist due at 11:00, the band and the morning-after
    collection all keep their times; an end brought forward or put back
    leaves the collection where it was agreed.
  - A leaving time moves by as much as the arrival, so a stay keeps its
    length. Only an arrival whose times change moves its revision, so an
    office form open on one the change leaves alone stays good.
  - *A supplier marked in*, in the building or come and gone, is a fact of
    the day they came and stays there, plan and door marks together: that
    day's read, and lock-up, still hold someone in the building, and the
    booking's new day never shows an earlier visit as its own. So a gone
    visit's plan does not move either. Such an arrival holds the move instead
    (`held_move_ms`, every move summed; nothing the office sees changes, so
    its revision stays). An Arrived taken back applies it: the tap was a
    mistake, so the supplier goes where the moves took everyone not marked
    in, and the revision moves, as the plan did. A Gone taken back leaves
    them in, on their day, still holding it. New times the office gives
    them are their plan, as for anyone not marked in, and let the held move
    go; a new door or note keeps it.

  An edit undone by its own reverse puts every supplier back exactly where
  they were. Each save is one edit: a booking moved a day later in two saves,
  the end and then the start, is two changes of length and carries no one; a
  move carries its suppliers when it is made in one save (a drag on the Diary
  board, or both times changed in the drawer together). Two edits undone
  together are read as one edit: had the office opened the room from 10:00 and
  then closed it at midnight, each moving no one, then put both back in a
  single edit (the start four hours later, the end one hour later), the hour
  both edges share reads as a move, and every supplier moves an hour later. An
  arrival the new times now cover (a collection inside a later end), or leave
  further off than a new one may be (more than two days before the new start,
  or more than a day after the new end), keeps the time agreed with them; the
  office changes it (one left on a day the booking no longer covers is named
  in the booking's panel: below), and a change of its times is refused
  (`ARRIVAL_OUTSIDE_BOOKING`) until they are back within those bounds (a
  change of its door or note is not). The floor is told of every move of the
  booking (`booking-move-feed.ts`).
- **Facts at the door.** First tap wins: the arrival is held from the tap's
  read until it commits, so a second tap waits and reads the first back. A tap
  that writes an arrival time must fall between twelve hours before the
  supplier is due and a day after they were due to leave. Gone for someone
  already in is never refused for lateness. The floor's read says the move a
  supplier marked in holds (`heldMoveMs`), and the board asks before an Undo
  of their Arrived would apply it: "Take back Clyde Staging’s arrival? They
  would then be due Thu 12 Nov at 08:00, with the booking." Taken back, their
  row stays on that board day as the answer left them ("Not marked in · now
  due Thu 12 Nov at 08:00, with the booking"), so the tap is not lost from
  sight; a tap made again there that the day rule refuses says so beside it.
- **The office's changes.** An arrival's times are held to its booking (two
  days before it to a day after it ends) when they change; a new door, note
  or contact is not, sent with the times as they stand, as the board's form
  sends every field. So a supplier marked in whose booking has moved away
  from the day they came can still have their door or note changed. A time
  sent back as the board shows it, to the minute on the venue's clock, is the
  time it was, and the stored instant stands: the form cannot say which of
  the night's two 01:30s it is, nor its seconds, so a door or note change
  never moves a supplier an hour or lets go of the move they hold.
- **Once per Save.** An add may carry the house `Idempotency-Key`: a resend
  answers with the first add (200, `idempotency-replay: true`), two at once
  make one, and the key with another booking is refused.
- **History.** Every mark, mark taken back and removal writes a
  `booking_supplier_arrival_events` row in the same transaction. A Gone for
  someone nobody marked in marks them in too, and writes both rows, by the
  same person at the same moment. Marks carry the person's name; a removal
  keeps only the account, and its row outlives the arrival.
- **The day's read.** The board reads from the shown date's midnight to the
  next boundary hour, so it holds the small hours of the night before as well.
  The panel lists the board's own day (`boardDayOf`); a supplier from another
  day in that read shows, with that day named, only while they are still
  marked in and not out, or late at the door on today's board, or once they
  were marked gone on the board's day, or were tapped (marked, or a mark taken
  back) on this board's day, or had a change or removal the office made there
  refused (the refusal is said beside the row; for a supplier the panel no
  longer draws, as one moved meanwhile to another of the booking's days, it is
  said beside the booking, naming them). Who was so kept is held above the
  panel for the board's day (`useSupplierTaps`, held by the page), so a
  mistaken tap on last night's supplier can still be put right in a panel
  drawn afresh that day; the next board day starts with none. Typed times are
  placed on the board's night only once the venue's boundary hour is read
  (`useDayBoundary`).
- **Due on a day the booking does not cover.** A change of the booking's
  length leaves a supplier at the time agreed with them (above), which may be
  a day the booking is no longer on, where no day's read finds them beside it.
  So the arrivals of the booking whose slot is open on the day shown are read
  by its id as well (`GET ?bookingId=`: the floor's access, the venue's scope
  and the day read's rules: a booking off the Diary or of interest only reads
  none but anyone still in, and another venue's booking reads as having none),
  with the booking's hours from the same read: the days it covers are judged
  by those, not by the calendar's slot, which may be older (its socket down,
  or its read again not in yet), and while the booking as read is not on the
  day shown, its suppliers listed here offer no Change onto that day.
  On each of the booking's days its panel names every supplier nobody has
  marked in whose board day the booking is not on, as the board reads a day
  (its date's midnight to the next boundary hour, any booking overlapping it),
  by that day and the side of the booking it falls on: "Due Thu 12 Nov at
  07:00, before this booking’s first day". A time in the small hours names the
  night before's board it belongs to, as the calendar dates it a day later:
  "Due 01:00–05:00 on Sat 14 Nov (Friday night’s board), before this
  booking’s first day". The office's Change types their times for the day
  shown, as its form says back, and Remove takes them off; the floor sees
  them, with no door to mark. Anyone marked in is a fact of the day they came
  and is not named there.
- **Open forms.** The office's open add or change form, with what is typed in
  it and an add's key, is kept above the panel under the person, the venue,
  the board day and the booking (`supplierFormsKept` through
  `useSupplierForms`, in `lib/unsent-words.ts`). A panel drawn afresh, as when
  the day is read again once a late boundary hour arrives, or the board come
  back to from another page, opens it as it was left; Cancel, or a change
  made, lets it go, and leaving the board lets one go in which nothing was
  typed. A Save that fails once the board has been left, or another day or
  booking opened, is said over the page to the person who pressed it, and says
  that the words are kept only while they are.
  **There is one form at a time in a panel.** "Change" on another supplier, or
  "Add a supplier", opens nothing over a form that is written in or being
  saved: the panel says to finish that one first, or to wait for its answer,
  and the keyboard goes to its Save. A change is drawn in its supplier's row,
  so while they are not listed (the suppliers, or the venue's night hours,
  still to be read) the line beside "Add a supplier" says whose change is kept
  and when its form opens, and the keyboard stays on the button pressed.
  **What is typed after Save was pressed is not lost when that Save succeeds.**
  The form stays open with it and says that it is not saved yet. A supplier
  just added goes on as a change of that supplier, at the foot of the panel;
  so does an add whose answer was lost, was put right and pressed again, when
  the server answers with the supplier the first press made.
  **A change refused because the supplier has changed since the form opened
  keeps what was typed** (`lib/supplier-draft.ts`): once they are read again
  the form takes what changed in the boxes nobody typed in, asks about each
  box that both changed (`components/dashboard/SavedOrYours.tsx`), and the
  next Save goes from the newer copy. The same holds after a Save whose answer
  never came, where what stands now may be that very Save: when nothing is
  left to save, the form closes and says so under the supplier's row, until
  another form is opened or the supplier changes. After a Save with no answer,
  a refusal that says nothing of that Save (signed out, not allowed, too many
  tries, not a valid form) says that the one before it may have been saved. A
  supplier whose change form is
  open stays listed while the day's read holds them, even past the rules above
  (a late window that ends meanwhile). Once a read that stands no longer holds
  them (a colleague removed them, a move took them off the day while the
  booking stays on it), the form closes, the booking's line says the change
  was not saved, and the keyboard goes to "Add a supplier"; a Save already out
  is left to its own answer. It waits until the venue's night hours are read,
  as which night a supplier belongs to is not known before that, and until the
  booking has been read once; while the day's bookings are being read again, as the
  booking may be leaving the day; and while the day's read and the booking's,
  landing apart, disagree (the booking's holding the supplier within the day's
  read, which does not). When the booking itself leaves the day (moved in the
  Diary, cancelled), its panel closes with its slot: once the night hours are
  read and the day's read stands, the page lets every form kept for it that
  day go and says so among the left-the-day notices ("Dinner is no longer on
  this day, so the change to Govan Hire was not saved", or for an add with
  anything typed, "... was not added"), until its OK puts it away; the
  keyboard comes to that OK if the closing panel dropped it. A form whose Save
  is on its way is left until that answer is in. After a Save with no answer
  neither sentence says that nothing was saved: nobody can tell from here, and
  a move takes the booking's suppliers with it, so it says where to look
  first. After a Save that was answered, with more typed since, it says that
  the change was saved and that what was typed after it was not. These notices last as long as the board is open, the forms as long as
  the page is not loaded again; the browser asks before a reload that would
  lose something typed or a Save on its way.

## Limits in this release

The board shows a supplier only in the panel of a booking that has a slot on
the shown day, and only from that day's read (the shown date's midnight to the
next boundary hour), or, nobody having marked them in, named in that panel as
due on a day the booking does not cover. Such a supplier has no door on their
own day, where the booking has no slot: until the office puts them on one of
the booking's days or removes them, no board marks them in or calls them
late. The API keeps everyone marked in and not out in the floor's read, but
this release has no board view that reads across days or across bookings off
the board, so two kinds of supplier still in the building are in no panel of
it, and no board can mark them gone. The event-day board of the booking's
event does list them, but only to be read, and only one event at a time:

- **Marked in on an earlier board day.** Overnight security due at 22:00 on
  Friday and marked in leaves the board when it turns to Saturday at the
  boundary hour: Saturday's read begins at Saturday's midnight, and only
  today's board marks the door. A supplier marked in whose booking the Diary
  then moves to another day stays on the day they came (above), in that
  day's read, but the booking has no slot there now, so no panel shows them.
- **Marked in for a booking that has left the board.** A booking cancelled,
  released, lost, expired or deleted, or turned back to interest only, has no
  slot, so a florist marked in for a wedding called off at 15:00 appears
  nowhere on the Day Board.

The record keeps such a supplier as in the building until a board marks them
gone. The building's "Marked in, not out" list, which reads a day and a half
back by the planned time and across every booking, is #365's: it holds all
of these, as a mark keeps the plan on the day the supplier came. Until it is
live, the floor's lock-up does not learn of them from the board.

What the board keeps above a panel of who was tapped or refused on a board
day, and the notices of forms whose booking left the day, lasts as long as
the board is open: a reload, or the board drawn afresh as the screen becomes
the wall or stops being it, starts with none, so a supplier from another day
that only a tap kept listed leaves the panel again. The office's open forms
outlast the board but not a reload.

## Retention (Blake, 12 November 2026)

- A supplier's contact and the office's note are cleared
  `SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking` (365) days after the booking
  ends, by the nightly clean-up. The pass is idempotent and moves the
  revision, so a form opened before it cannot write the contact back.
- The supplier's name, the times, the door and the door marks stay as the
  venue's record. The names of the staff who marked a supplier in or out
  (`arrived_by_name`, `left_by_name`, and the history's names) are kept as the
  record of who was in the building, after an account is deleted too. There
  is no erasure path for them by design; the privacy policy says so, and
  gives the lawful basis for both: Article 6(1)(f), legitimate interests
  ("Receiving suppliers at the door").
- Within the year, erasure: when a person is erased (`POST
  /people/:personId/erase`, and the 24-month pass, both
  `services/people-erasure.ts`), their full name and addresses are taken out
  of the contact and note of every arrival on their bookings, and the
  revision moves with them; the supplier's name, the times, the door and the
  staff names on the door's marks stay, as above, and so does the door
  history's copy of the supplier's name, also when the office entered the
  client as the supplier. A phone number in that text, a supplier's own
  contact who asks, and a client's name typed into what they do are by hand
  ([erasure requests](../operations/erasure-requests.md) lists them).
