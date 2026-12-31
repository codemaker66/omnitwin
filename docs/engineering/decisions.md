# Prepared decisions (goal 09 M1)

A consequential change reaches the venue as a **prepared decision**: what it
is for, the options with a recommendation and its reasons, each option's
consequences and the exact change it would make, what is not known, and who
may approve it. It executes only on approval, through the Diary's own command,
after the venue's current state is read again. Every step is kept in the
decision's history.

AI proposes, deterministic checks evaluate, people authorise (goal 09). A
decision is prepared by deterministic code from the venue's own records; a
language model never prepares, approves or executes one.

## Where it lives

| Part | File |
| --- | --- |
| The object, its classes, who approves | `packages/types/src/decision.ts` |
| Storage and history | `packages/api/drizzle/0108_decisions.sql`; `decisions`, `decision_events` in `db/schema.ts` |
| Prepare, decide, withdraw, read | `packages/api/src/services/decisions.ts` |
| Routes | `packages/api/src/routes/decisions.ts` (`/decisions`) |
| Tests | `packages/types/src/__tests__/decision.test.ts`; `packages/api/src/__tests__/decisions.test.ts`; `packages/api/src/__tests__/decisions-postgres.test.ts` (platform database gate) |

## The first decision: moving a booking (M2's first)

`POST /decisions/booking-time-moves { bookingId, startsAt, endsAt, reason? }`
prepares from what the Diary holds. The same person asking for the same move
again, for the same reason, while the Diary and the decision's urgency are as
they were, is answered with the decision that stands; anyone else's request is
their own. Times are between
the years 2000 and 2199.

- **The phases that move with it** are the ones the Diary's move carries: its
  event's phases in the booking's room from a day before the booking until it
  ends, set-up included, except a phase inside another live booking of the
  same event (`phaseMovesWithBooking`, beside the SQL in `event-binding.ts`).
  They go where the Diary puts them (`carriedPhaseAfter`): by the part of the
  change both of the booking's edges share, as its suppliers' arrivals do, so
  a change of its length moves none of them, the event's arrival (its doors
  phase) among them; and the room's Setup that began at the booking's start,
  whatever its length, takes a new start at or before its end and keeps that
  end, so the set-up opens with the hire, while a new start past its end
  leaves it to move with the other phases, before the hire (see the owner's
  ruling below). The assumption counts only the phases put somewhere else.
  They are part of what the decision is prepared on: a phase added or moved
  since makes it stale. A room block's phases move with it even when its
  event has been called off, and, as in the Diary's conflict view, they are
  not weighed against the room's other use.
- **Its consequences** come from the Diary's own conflict engine
  (`services/calendar-conflicts.ts`), run with and without the move on the
  room's bookings and phases from two days before the earlier of the
  booking's times now and the times asked for to two days after the later
  (the booking itself always, wherever it is). A
  consequence is a finding after the move that the engine did not find
  before, or a turnaround that gets shorter (with its figure before): a
  confirmed booking in the way (blocking), a hold it would overlap, too little
  turnaround either side, the same event's other day (warnings). A turnaround
  is the arriving booking's, whose guideline applies: a booking moved to the
  other side of its neighbour meets that neighbour's guideline as a new
  finding, and the gap a booking leaves between two others is not one. A
  turnaround the move makes longer is not one either: that is what the move
  is for. The engine merges an event's entries in a room into one block of
  time; the move is weighed with the booking's block as only the booking and
  the phases it carries, and the rest of its event apart, the same way before
  and after the move. So another day of the same event, or a phase the Diary
  leaves where it is, never stretches the booking over a neighbour and hides
  that gap, and a turnaround is compared with the same booking's own. Gaps
  within the event are not weighed. A gap next to what moves that no turnaround rule covers is said too
  ("not fully checked"); a gap elsewhere is not the move's, and does not make
  the decision stale.
- Two more come from outside the engine: a live hold the Diary's update would
  refuse to move without its decision date, owner and next action (blocking,
  by the Diary's own check), and a room closure the move puts the booking in
  more of than now (a warning: the engine does not weigh a closure, and the
  Diary lets a booking move into one, so the approver decides).
- At most 30 are listed, blocking first; the rest are counted ("And 12 more
  like those above"), and the "not fully checked" note is never counted away.
- **Move** is executable unless something blocks it, and recommended only with
  no warnings. Its mutation is the Diary's `booking.update`, with a command id
  minted when it was prepared.
- **Keep** changes nothing; deciding it is the decline, whatever has changed.
- **Not worked out yet**, said on every time move: the staff rota, catering and
  equipment. They are M2's remaining consequences.

A decision is checked against its schema before it is kept, and read back in
the same transaction, so one that could not be shown is never kept. A row an
older version kept that this one cannot read is left out of the venue's list
and answered 409 `DECISION_UNREADABLE`, rather than failing the list.

## A booking's start is the start of the hire (the owner, 5 December 2026)

Among the decisions the owner took on 5 and 6 December 2026, each asked as a
choice between stated options, `docs/sessions/2026-12-09.md` records this one:

> A Diary booking's start is the start of the hire window, set-up included.
> The hallkeeper's sheet takes "Guests in" and "Ready by" from the doors phase.

As built:

- **The doors phase** is the event's own timed arrival (the phase keyed
  `arrival`, or a key-less phase named Arrival) in the booking's room. Its
  start, when it lies inside the booking, is the sheet's Guests in, and Ready
  by unless the planner typed a final-touches time (`hireDoors` in
  `packages/types/src/sheet-brief.ts`, read by the sheet, its PDF, the phone
  card, the print line and the Day Board's line). Nothing else is read as the
  doors, not the end of a Setup phase however long it is. Without such a
  phase the sheet reads the booking's start as Guests in, as it did before.
- **A change of the booking's length** moves none of its phases, so it
  leaves the doors where they are. The room's Setup that began at the
  booking's start opens with a new start at or before its end; a new start
  past its end leaves it where it was, before the hire (`carriedPhaseAfter`,
  above). Two such changes still take the sheet back to the booking's start,
  because the arrival is then outside the booking and is not read: a later
  start that passes the doors, after which Guests in reads later than the
  arrival saved, and an earlier end at or before them.
- **The arrival's start is trusted as a time a person set.** The When ribbon
  writes it only from one: Doors moved or set on the ribbon, or the start the
  arrival already holds. Moving Live alone where Doors is only drawn, on an
  arrival with no time yet or one its booking has left behind, stores nothing
  and asks for Doors. A writer that stored a drawn default as the arrival would
  print that default as the doors.
- **The ribbon's time field sets only the booking's start and end.** "7 for
  7:30" typed there (guests come at 7, the event begins at 7:30) starts the
  booking at 7 and stores no 7:30, so the field does not suggest it. The
  ribbon says that 7:30 is left out: in the office, that Doors and Live have
  their own markers; to a client, whose proposal has no place for it, to tell
  the office once it is sent, with "Ask for something" on the event's page (they
  can write there once the house holds a time). It does not write the arrival from it, because the booking's
  start is the start of the hire, and that would be a second save that can
  fail alone.
- **Two changes can still move the arrival later than guests come:**
  - Both edges of the booking changed in one save, by different amounts in the
    same direction, move it by the smaller amount, as a client's window
    proposal does too. A booking from 15:00 to 23:00 with its arrival at
    18:00, changed to 16:00 to 23:30 in one save, has its arrival at 18:30,
    and the sheet says Guests in 18:30; if the guests still come at 18:00,
    that is half an hour late.
  - A booking moved whole across a clock change keeps its arrival beside its
    start. One from Saturday 18:00 to Sunday 18:00 (GMT) with its arrival at
    Sunday 12:00, moved a week on to 27 and 28 March 2027, when the clocks go
    forward that night, has its arrival at 13:00 BST, so the sheet says 13:00
    when guests come at 12:00.

## Deciding

`POST /decisions/:id/decide { optionId, decisionDigest }`, by someone who holds
the approval for the decision's class at its venue (`DECISION_APPROVER_ROLES`,
from `docs/operations/people-matrix.md` §4; never `canManageVenue`). A time
is approved by the venue's staff or admin (Blake, 10 October 2026), exactly
the Diary's write roles (a test keeps them equal). A guest-count change, a
stock shortage and an unanswered request are approved by its admin, with the
manager only if Blake says so, and cannot be carried out yet
(`NOT_CARRIED_OUT_YET`). A platform admin is not a member of the venue and
approves none. One class's approval never implies another's.

`decisionDigest` is the `digest` of the decision as read: the answer names the
decision it is for, so another decision on the same booking, or one read
before it changed, is never decided by mistake (409 `DECISION_MISMATCH`).

In one transaction, under a lock on the decision (taken once the person is
known to work at its venue):

1. A decided decision answers the same choice as it did the first time, a
   refusal included (`Idempotency-Replay: true`), and refuses another (409
   `DECISION_CLOSED`). A superseded one answers with the decision its
   revisions have come to, as it stands: as a replay to the choice that found
   it stale, and without one to any other.
2. "Keep" declines, with nothing to check.
3. The booking is read again, locked, and the move's consequences worked out
   again. If the booking, the phases moving with it or the consequences
   changed, or the decision expired (a day, or the booking's start if
   sooner), **nothing executes**: the decision is superseded by a revised one,
   which is returned (409 `DECISION_STALE`, `details.revised`). The revision
   is still the asker's (theirs to withdraw, in their words); its `prepared`
   row is the approver's, who found it stale, with the asker as `askedBy`. If the booking is already at the asked
   times, nothing is left to decide (409 `NO_CHANGE`).
4. The move runs as `updateBookingCore` with the prepared booking state as its
   precondition, and is recorded in the `diary_commands` ledger under the
   decision's command id. If the venue's own rules refuse it, nothing changes
   and the decision is `failed` with the refusal in its receipt.
5. The receipt and the history row are written in the same transaction. An
   unexpected error while carrying it out rolls the whole step back, the
   decision stays `prepared`, and an `execution_error` row is written to its
   history.

An executed move is announced to the live Diary after commit (`diary.changed`),
as its own writes are. Not covered: what another person writes to the room in
the instant between the last read and the move is not seen (a hold pencilled
into the new time, a booking next to it, a phase added to the event); a
confirmed booking there is refused by the database's own no-overlap rule.

## The decision history, and what is kept

`decision_events` keeps one row per step: `prepared`, `executed`, `declined`,
`failed`, `stale` (with the revised decision's id), `withdrawn`, and
`execution_error`. Each row records who took the step and its particulars. It
is append-only: triggers refuse update, delete and truncate. A decision's
`body` (what it was prepared as) never changes. Its status changes once, from
`prepared`. Decided decisions are final at the database (`decisions_guard_update`).
`GET /decisions/:id` returns the decision with its history.

Kept for good, so nothing kept names a person. A decision holds ids, times,
rooms and the Diary's refusal codes; its consequences are written from times,
never from a booking's title (a viewing's title is the enquirer's name). The
booking's title is read from the Diary when the decision is read
(`subjectTitle`, null once the booking is deleted). The asker's reason, free
text that can name someone, is in its own column, which can be erased (set to
null) at any time and nothing else with it. Preparing is limited to 30 a
minute a person.

**Deploy order.** Drizzle applies only migrations later, by their journal
time, than the last one applied. `0108_decisions` (written as 0105 on 27
October, renumbered on 12 November) follows master's 0107 at journal idx 105.
A migration deployed before another with a later journal time makes that one
be skipped without an error, so whichever open migration lands after another
takes the next number and a later journal time at its merge slot.

## The rest of goal 09, as of 27 October 2026

| Slice | State | What it needs |
| --- | --- | --- |
| M1 decision object | Landed for the booking time move: types, storage, capability, revalidate-on-stale, receipts, history, tests for scope, stale approval, duplicate execution, partial failure, withdrawal, recovery, and the release review's cases | A screen for prepared decisions (the Diary today moves by direct action, which expresses approval) |
| M2 first three decisions | The time move is prepared and executed. A guest-count change and a stock shortage have classes and approvers only | Their preparation from goal 06 S8 and goal 05 S7; the rota, catering and equipment consequences |
| M3 unanswered request | The class and its approver only; requests escalate today (`services/requests.ts`) | HUMAN.md 8: the duty admin, by name |
| M4 brief to alternatives | Event Architect's three deterministic candidates with repair hints; no explicit no-fit | HUMAN.md 13: three hard real briefs and the venue's rules |
| M5 feasible offers | Not started | Goal 05 stock and goal 06 holds as inputs |
| M6 Truth Mode, selection-aware | Configuration-level summary only | Per-target evidence |
| M7 Guest Flow Replay | Seeded and deterministic per run | Runs across seeds; T-306's bar-queue zone |
| M8 Event Memory | Not started | Real actuals from goal 06 events |
| M9 bounded delegation | Not started | HUMAN.md 16, and shadow runs to exist first |

Goal 09's done-when needs every row and an admin-effort baseline measured
before any improvement factor is claimed. None is claimed here.
