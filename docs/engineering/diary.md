# The Diary: holds, their options, and who may listen

What decides a hold's place, the order every writer takes its locks in, and
what the live channel asks the database. How a booking belongs to its event is
in [the bind](the-bind.md); what a change prepared for approval does is in
[prepared decisions](decisions.md).

## A hold's place

The live holds of one room whose times cross are a ladder. Each has an option
(`bookings.rank`), and each client is told theirs. Times are half-open: a hold
that ends as another begins contests nothing.

- **Nobody is given a place another hold has.** `optionTaken` and
  `optionRefusal` (`services/hold-option.ts`) answer `OPTION_TAKEN`, 409, with
  who has it and `details.next`, the next free one. Judged when a hold is made
  or made provisional with an option named, when one moves to another time or
  room, and when its option is raised to one that is taken. A joint mark shares the
  place only with the change that gives it: the mark a hold already has was given for
  the holds it stood beside, and it goes when the booking is no hold any more.
- **Nobody loses a place because of a change to another.** When a hold goes, the
  ladder closes up behind it (`services/hold-ladder.ts`, over
  `resequenceLaddersAfterExit`). Released, lapsed, lost, cancelled, put back to
  interest only or made a house block, it leaves a ladder that is numbered from 1
  again (`ladderAfterLeaving`). Moved to another time or room, or given another option
  or mark, it moves up only those that stood behind it (`ladderAfterMove`): the option of
  nobody ahead of it or beside it changes. A hold that is confirmed does not go: it stands
  over the ones behind it, and they keep their places.
- **A hold for the whole day ties a morning and an evening into one ladder**, as any hold
  does that crosses two others which do not cross each other. The morning's 2nd option then
  stays 2nd when its 1st goes while the evening still has a 1st, and its owner is told
  nothing. It has nobody ahead of it, but the ladder has a 1st option.
- **Two holds swap in one save.** Giving the 1st option 2nd place moves the hold
  that was 2nd up to 1st. The old way, two saves with both at one option in
  between, still ends the same: the second save changes nothing.
- **A hold moved straight back has its option again.** That is the Diary's Undo
  (`services/hold-undo.ts`). Within two minutes (`QUIET_UNDO_MS`) the ladder is put as it
  stood: its option, those it had moved up, and its mark while one it shared with still
  stands there. Where the mark that said they share was the other's and has ended
  meanwhile, it carries the mark itself. How it stood is kept in the API's memory and compared with the rows under
  their locks, whoever moves it back. Later than that, when it or a hold it moved up has
  another place, option or mark by then, when somebody has taken a place it would give
  back, or after the API has started again, the move back is judged like any other, and
  refused when another hold has its option.
- **A joint mark means somebody shares the place.** The Diary marks only the hold made
  beside another, so two holds share when either is marked (`jointlyPromoted`). The mark
  ends with the last partner, in the update that closes the ladder, or in the one that
  confirms the partner (`endMarksSharedWith`), and never while two still share. The two
  move up together.
- **A cancelled hold put back** takes the option it had if that is free, and
  otherwise the next free one, on its own. It has its joint mark again only beside
  joint holds that still share that option.
- **A client's proposed time that moves** (`services/window-proposals.ts`) goes
  behind the holds already where it goes.

The page foretells who moves up when a hold is ended (`ladderAfterExit`,
`packages/web/src/pages/diary/lib/lifecycle-ending.ts`) by the rule of `ladderAfterLeaving`.

## Who is told

A hold that becomes 1st option gets an in-app notice to its owner, or to the
office when nobody owns it, written in the transaction that moved it
(`services/hold-promotion.ts`). Nothing is emailed. Where a confirmed booking
stands over the hold, the notice says there is nothing to offer the client yet; when
the last such booking goes, its owner is told that the date is free to offer
(`tellFreedHolds`). A 1st option still under another confirmed booking hears
nothing until that one goes too. One that had moved up, and goes down again because the
hold ahead of it is moved straight back, is told that it is no longer 1st. The days are
said by the venue's own clock (`utils/venue-day.ts`), in reminders as in notices.

## The order of the locks

Every writer that gives, frees or changes a place takes these in this order, and
only the ones it needs. A writer that took a later one first would wait for a
writer that waits for it.

1. The options of each room it leaves or joins, by room id: `lockRoomOptions`,
   an advisory lock for the transaction.
2. Those rooms' live holds, by booking id, `FOR UPDATE` (`lockLadders` takes 1 and
   2), and then the booking itself. Confirming a hold takes them too, for the mark of
   one it shared with.
3. For a client's proposal only: that person's proposals for that event, an
   advisory lock.
4. The room and its venue (`lockLiveRoom`).
5. The enquiry.
6. The events, by id (`syncEventStatuses`).

A change reads the booking first to learn its rooms, takes 1 and 2, and reads it
again under its lock. When the booking has moved meanwhile, `LadderMoved` rolls
back to the savepoint, which gives those locks up, and it begins again, three times at
most, then answers `BOOKING_STATE_CHANGED`. An owner of the transaction that locks the
booking itself (a decision being carried out) calls `lockLaddersOfChange` before it
does.

## A decision date comes before the booking

`decisionAfterStart` (`packages/types/src/booking.ts`): a hold is decided no later
than it starts; the same moment is allowed. A new hold is refused by its schema, at
the field. A stored one is judged by `refuseLateDecision`
(`services/decision-date.ts`, `DECISION_AFTER_START`, 400) only when one of the two
dates changes, so a hold stored late from before the rule can be read and edited in
every other way. The refusal names both moments by the venue's clock.

## Conflicts on the calendar

`services/calendar-conflicts.ts` reports, besides holds and changeovers, a
booking over a closure of the room, and an event's plan over a closure, over
another event's booking or over another confirmed event's plan. They are warnings
of the type `hold_overlap`: a page opened before a release reads the answer by a
strict list of types, and one it does not know would leave it without any
calendar.

## Who may listen on the live channel

`/ws/diary` reads its person again before every command. A screen that only listens is
asked about when its person's access changes: the route that takes someone off
a team, and the sign-in provider's webhook, emit `access.changed`, and
`DiaryAccess` (`ws/diary-access.ts`) asks about that person's screens and no others.
A question the database could not answer is asked again at the next heartbeat.

The heartbeat still pings every 20 seconds and closes screens that have gone quiet,
and reads nothing. Everyone is asked about once an hour, whatever has been told: that
catches a change made by hand in the database, or on another copy of the API, whose
bus this one does not hear. A new route that takes access away must emit
`access.changed`.

The page judges its line as well (`watchLine`, `pages/diary/lib/live-protocol.ts`), since
no browser says in time that one has died without a goodbye: the socket goes on reading as
open, and `close()` on it is answered minutes later. The page looks every 15 seconds and
pings, and every frame counts as a sign of life. A line that has brought nothing for 45
seconds by the clock, the answer to the page's last ping included, is let go there and
then, as if it had closed: the page says that it is reconnecting, opens another after the
usual wait, and reads everything again. That is within a minute of its death. A browser
runs a hidden tab's timers once a minute, so there it can take two, and after a sleep it is
the second look, within half a minute. Silence alone lets no line go: a layout's socket
sends its own pings only to those in the room, so for anybody else signed in it is silent
between a hidden tab's looks. The Diary's line (`useDiaryLive`), the requests'
(`lib/requests-live.ts`) and a layout's live room (`live-client.ts`) all do this; a new one
must too, and its server must answer a ping. The Day Board says Live only while both of its
lines are up, and after the requests' was down, only once the list has been read again.

## Checks

- `packages/api/src/__tests__/hold-ladder-moves-postgres.test.ts` and
  `hold-options-postgres.test.ts` (platform database gate): moves, swaps, endings,
  and two connections crossing each other.
- `window-proposals-postgres.test.ts`: two first proposals at once are one hold; a
  proposal beside a hold being made.
- `services/hold-hygiene.test.ts`, `hold-promotion.test.ts`,
  `services/calendar-conflicts.test.ts`: the rules without a database.
- `ws/diary-live.test.ts`, `socket-identity-postgres.test.ts`: what the live
  channel asks, and who stops hearing.
