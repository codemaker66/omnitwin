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
| Tables | the migration tagged `booking_supplier_arrivals` in `packages/api/drizzle/`, which follows #361's `floor_change_move_places` (the release queue sets both numbers at merge) (`booking_supplier_arrivals`, `booking_supplier_arrival_events`) |
| Routes | `packages/api/src/routes/supplier-arrivals.ts` (`/venues/:venueId/supplier-arrivals`) |
| Rules | `packages/api/src/services/supplier-arrivals.ts` (the move rule: `plannedAfterMove`) |
| Retention pass | `packages/api/src/services/supplier-arrival-retention.ts`, run by `scripts/run-cleanup.ts` and `POST /admin/cleanup`; dry run at `POST /admin/retention/supplier-contacts` |
| Board | `packages/web/src/pages/hallkeeper/DayBoardSuppliers.tsx`, `lib/use-supplier-arrivals.ts`, `lib/supplier-times.ts`, `lib/supplier-notices.ts` |
| Proof | `packages/api/src/__tests__/supplier-arrivals-postgres.test.ts` (on PostgreSQL), `supplier-arrivals-move.test.ts` (the move rule) |

## Rules the code holds

- **Who.** The floor reads (`canManageVenue`) and marks the door
  (`canRecordObservation`); the office plans (`canAdministerVenue`). Every
  read and write is scoped by venue, and the composite key onto
  `bookings(id, venue_id)` keeps any writer from filing one venue's supplier
  under another venue's booking. The wall reads none: it shows no contacts.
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
  where the move left the booking, and a change that waited is refused as
  made from an older copy when the move moved its supplier. A change of the
  booking's times by the Diary or by a proposer moves the arrivals' planned
  times in its own transaction (below). Every write takes the booking before
  the arrival, as a move does: the floor's taps and the office's removal hold
  it `FOR KEY SHARE` first (`holdBookingOf`), so one made during a move waits
  for it rather than deadlocking with it.
- **When the booking's times change** (`plannedAfterMove`). A supplier's
  time is an appointment the office agreed with them, not a phase of the
  booking, so it moves only as far as the change makes it. The Diary's edits
  (`updateBookingCore`) and a proposer moving their own proposed time
  (`proposeWindowCore`; accepting a proposal changes no times and moves
  nothing) apply one rule:
  - *The move.* However far the start and the end both move the same way
    (the lesser of the two; nothing when they move in opposite directions or
    one stays), every arrival moves too. A booking moved whole, start and end
    by the same time and whatever its room, carries every supplier with it,
    keeping their place beside it, across a change of the clocks too.
  - *The change of length*, what an edge does beyond that move, is judged
    against the booking's new times. An arrival **inside** them stays where
    the move put it. Inside means the visit meets the booking: the supplier
    arrives no later than its new end and is still there at its new start,
    that is they leave at or after the new start, or, with no leaving time,
    arrive at or after it (a visit with no leaving time is the instant they
    arrive; both edges count as inside). One wholly before the new start
    (leaving before it, or with no leaving time arriving before it) moves on
    with the start, by the start's change beyond the move; one arriving after
    the new end moves on with the end, by the end's change beyond the move.
  - *The bounds.* Wherever that puts them, an arrival is then held within
    the window the service allows a new one, two days before the new start to
    a day after the new end, brought to its nearer edge if it would fall
    outside (only a booking cut by more than a day can do that).
  - A leaving time moves by as much as the arrival, so a stay keeps its
    length. Every arrival of the booking follows, marked in or not: the
    door's marks are their own columns and stay as recorded facts, while the
    plan follows the booking, so a mistaken Arrived taken back after a move
    leaves the supplier where the move put them. Only an arrival whose times
    change moves its revision, so an office form open on one the change
    leaves alone stays good.

  So when the office opens the room from 10:00 instead of 14:00 for the
  decorating, the florist due at 11:00, the band and the morning-after
  collection keep their times, and only a delivery wholly before 10:00 keeps
  its lead on the new start; an end brought forward takes a collection with
  it, keeping its half hour after the end. An arrival a longer booking now
  covers stays where it is, a collection included: one that should come later
  is the office's to change. A change undone is not always undone for the
  suppliers, as no rule that reads only the booking's times can know why an
  arrival stands where it does: had the office opened the room from 10:00 and
  then gone back to 14:00, the florist at 11:00, inside the longer booking,
  would on the way back be wholly before the new start and move on with it, to
  15:00. The floor is told of every move (`booking-move-feed.ts`), and the
  office changes a time the rule got wrong.
- **Facts at the door.** First tap wins: the arrival is held from the tap's
  read until it commits, so a second tap waits and reads the first back. A tap
  that writes an arrival time must fall between twelve hours before the
  supplier is due and a day after they were due to leave. Gone for someone
  already in is never refused for lateness.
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
  back) on this board's day. Who was tapped is kept above the panel for the
  board's day (`useSupplierTaps`, held by the page), so a mistaken tap on last
  night's supplier can still be put right in a panel drawn afresh that day;
  the next board day starts with none. Typed times are placed on the board's
  night only once the venue's boundary hour is read (`useDayBoundary`).
- **Open forms.** The office's open add or change form, with what is typed in
  it and an add's key, is kept above the panel for its board day and booking
  (`useSupplierForms`, held by the page). A panel drawn afresh, as when the
  day is read again once a late boundary hour arrives, opens it as it was
  left; Cancel, or a change made, lets it go. A supplier whose change form is
  open stays listed while the day's read holds them, even past the rules
  above (a late window that ends meanwhile). Once a read that stands no
  longer holds them (a colleague removed them, a move took them off the day,
  their booking left the board), the form closes, the booking's line says
  the change was not saved, and the keyboard goes to "Add a supplier"; a
  Save already out is left to its own answer.

## Limits in this release

The board shows a supplier only in the panel of a booking that has a slot on
the shown day, and only from that day's read (the shown date's midnight to the
next boundary hour). The API keeps everyone marked in and not out in the
floor's read, but this release has no board view that reads across days or
across bookings off the board, so two kinds of supplier still in the building
are shown nowhere, and no board can mark them gone:

- **Marked in on an earlier board day.** Overnight security due at 22:00 on
  Friday and marked in leaves the board when it turns to Saturday at the
  boundary hour: Saturday's read begins at Saturday's midnight, and only
  today's board marks the door. A supplier marked in whose booking the Diary
  then moves to another day is likewise listed only with that booking, on its
  new day.
- **Marked in for a booking that has left the board.** A booking cancelled,
  released, lost, expired or deleted, or turned back to interest only, has no
  slot, so a florist marked in for a wedding called off at 15:00 appears
  nowhere.

The record keeps such a supplier as in the building until a board marks them
gone. The building's "Marked in, not out" list, which reads a day and a half
back and across every booking, is #365's; until it is live, the floor's
lock-up does not learn of these two from the board.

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
  staff names on the door's marks stay, as above. A phone number in that text,
  and a supplier's own contact who asks, are by hand
  ([erasure requests](../operations/erasure-requests.md) lists the store).
