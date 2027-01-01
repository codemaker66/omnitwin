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

## Confirming by the venue's rule

A venue may say what has to be on record before it confirms a booking: the proposal
accepted, the agreement signed, the deposit received, or any of them. Its administrators and
managers set it in Venue settings (`services/confirm-rule.ts`, one row of
`venue_confirm_rules`, saved over the revision the page showed). No row, or one that asks for
nothing, is a venue without a rule: nothing is refused and nothing is called ready. No rule is
made up for a venue, and nothing is ever confirmed by a clock.

- **What a booking has** is read in one place, `factsOf` (`services/booking-readiness.ts`):
  the accepted proposal of its event, or of its enquiry where one of the two has no event.
  Accepted is the house's one rule (`acceptedAmong`, `services/deposits.ts`): a proposal filed with
  Archive after its client accepted it still is, and counts while no other stands at accepted.
  Signed means that the newest agreement is signed, for the version that was accepted, and
  is still the document that was signed: by the client on their link, or as the venue wrote it down, until that
  is taken back (`services/contract-signatures.ts`). What was written down is said on the day it was
  given. Received is the desk's one measure of a deposit
  (`standingDeposits`, [deposits](deposits-and-signatures.md)): paid as asked, also when a part was
  given back since. The sum said and kept is what the venue holds now. It is said also while the client has
  another version before them, which is not accepted yet. No proposal, or two that are
  accepted, is *not known*, and is never read as met.
- **The day decides which of an event's bookings a proposal is for** (`proposalDays`,
  `services/proposal-days.ts`): the one on the day that the accepted version names (`facts.eventDate`),
  and the others where the days follow one another without a gap, provisional and confirmed alike. A day
  is the Diary's, 04:00 to 04:00. On any other it is not known, and both dates are said. A version that
  names no day is for the event's one run of days, and not known where there are two.
- **One deposit never stands under confirmed bookings on two runs of days**: one that was on record
  as a booking was confirmed stays with it while that stands, wherever it is moved.
- **Whose a booking is, a person says** (`components/JoinToEnquiry.tsx` in its drawer, and
  `GET /bookings/:id/join-options`, `services/join-booking.ts`). One drawn on the board has an event of
  its own, so no proposal is joined to it. It is offered the open enquiries and accepted proposals of its
  own days, and a search finds the others by name; where the dates differ both are said. The join is
  `PATCH /bookings/:id` with that one's event and what was seen, so it keeps its option, owner and times,
  and Undo is the same change back. An enquiry with no event is opened as one first
  (`POST /enquiries/:id/event`), in a transaction of its own that holds the enquiry and nothing after the
  event. One that is closed, or whose records lead to several events, is not offered.
- **The event a booking leaves with nothing on it** is ended and kept: lost, or cancelled once it was
  confirmed (`statusOfEmptiedEvent`), with its plan off the room, and live again if the booking comes
  back. One not confirmed that an open enquiry or a proposal still asks for stays as it was.
- **The rule is held at the core**, inside the transaction that confirms
  (`services/confirm-by-rule.ts`), so every way there meets it: both transports of the Diary, the
  planner's ribbon, and a booking written as confirmed at once. The refusal is
  `CONFIRM_RULE_NOT_MET`, 409. Its sentence says the rule, what is missing and where to look,
  because an older page shows that sentence and nothing else, and the planner's ribbon shows it as it
  came (`WhenRibbon.tsx`). A new way to confirm goes through
  `judgeConfirmation` or `judgeNewConfirmed`.
- **An exception** is confirmed with a reason, and only where the rule allows one. A booking
  written as confirmed at once has nowhere to give a reason: it is saved as provisional first.
- **What it rested on is kept** with it (`booking_confirmations`): the rule as it stood, each
  fact with the record it was read from, the reason, who and when. Triggers refuse every change
  but the one that takes the reason out when somebody named in it is erased. A refused or replayed
  command keeps nothing.
- **Sums are shown** only to those who work with the money (`canManageCommercial`): the basis goes
  to others without them.
- **The lists** (`readyBookings`): the soonest first, not over, and with no confirmed booking and no
  closure of the room on any of their time. The drawer says what the room is closed for (`closedFor`);
  confirming is refused only where the Diary refuses it. `GET /bookings/ready-to-confirm` answers only those who may confirm;
  the calendar says it to everyone who reads the Diary, the 50 soonest and how many there are, and
  leaves the key out where the venue has no rule.
- **On the first screen** the soonest is confirmed with one press
  (`components/dashboard/enquiries/ReadyToConfirm.tsx`). It stands above the stages and the list, so
  it opens by itself only while the page is first drawn, or for a mouse that is over nothing beneath
  it. An answer that comes later is one line that moves nothing. Once open it changes only for a
  press. A press whose answer was lost goes again as the same one (`confirm-press.ts`), and is answered
  with the booking as it stands by then: one called off since is said to be, here and in the drawer
  (`noLongerConfirmed`, `lib/confirm-words.ts`). Who was told
  is named only after a press that confirmed the booking and was answered the first time: later, a
  hold beside it can have another owner, whom nobody told.
- `/diary?goto=<day>&booking=<id>` (`diaryBookingPath`) opens the Diary with that booking's drawer,
  and `/diary?ready=1` shows all that are ready. The id in a notice's link is also how an erasure
  finds the notice.

## Who is told

A hold that becomes 1st option gets an in-app notice to its owner, or to the
office when nobody owns it, written in the transaction that moved it
(`services/hold-promotion.ts`). Nothing is emailed. Where a confirmed booking
stands over the hold, the notice says there is nothing to offer the client yet; when
the last such booking goes, its owner is told that the date is free to offer
(`tellFreedHolds`). A 1st option still under another confirmed booking hears
nothing until that one goes too. Where the venue has a rule for confirming, whoever holds
another option on the room for that time is told as a booking is confirmed over it, in the same
transaction (`tellHoldsBeside`); nothing is released. One that had moved up, and goes down again because the
hold ahead of it is moved straight back, is told that it is no longer 1st. The days are
said by the venue's own clock (`utils/venue-day.ts`), in reminders as in notices.

When the last thing the rule asks for is kept, whoever may confirm the booking is told once
that it is ready (`services/ready-notice.ts`), beside the request and never as a condition of
it. Every route that keeps an acceptance, a signature or a payment calls `tellReadyBookings`;
a new one must too. It is told once: setting a rule, or making a hold for a proposal that
has everything already, sends nothing, and the first screen shows it. The notice goes when it is no
longer so: the booking has ended or stands on another day, or its event's proposal is for another date
now. `syncEventStatus` looks at that whenever an event's bookings change (`correctReadyNotices`).

## What a moved booking leaves behind

A move changes the booking and its event. The enquiry, the deal and a proposal already sent keep a date
of their own (`services/moved-date.ts`).

- **The answer to a move says so.** `leftBehind` stands beside the booking in the answer of
  `PATCH /bookings/:id` and on the live channel's acknowledgement: the open enquiries, the open deals and the sent
  proposals of the event (of the enquiry, where there is no event) that say a day it is not on any more, or one
  that this booking stood on and went from. It is optional: null is
  nothing, and left out is nothing told (a role that reads no deals, a page that did not say where the
  booking stood, a reading that failed). It is read on the move's own transaction, in a savepoint: a failure there never stops
  the move, and a request asks for no second connection.
- **An event covers days, not one day.** `held` is a booking's first and its last, by a day that ends at four in
  the morning, so a wedding that runs past midnight is on one. `eventDays` has the days of every live booking
  of the event. Nothing stores which of them the wedding is on, so the API never says which day a record goes
  to: one day is offered, and of several the person is asked. A day is never guessed.
- **A booking has gone from a day** when it does not stand on it any more, or when its first and its last day
  both moved the same way: Friday and Saturday moved by one day stand on the Saturday still, and the wedding
  may be on either. So a record on that day is asked about, and may well be right. A day added in front or behind is
  no such move. Two things follow. What looks like such a day is not told: one save that moves the wedding to the Friday and keeps
  the hall until the Saturday, or two saves that move first the end and then the start by a day. And the answer to an Undo names records that are right again, because the API cannot see that it is
  one: the page keeps how things stood before the first move and leaves them out (`useLeftBehind.ts`).
- **Bringing the dates along is a press of its own**, `POST /bookings/:id/bring-along`. It names the days
  that the page saw the event on, the day each record says, the day it goes to (any of those) and the records. It writes those that still say the first, leaves
  one that a colleague has given another date and says which, and changes nothing when the event is
  on other days by now (409 `BOOKING_MOVED_AGAIN`, with the days as they are). Asked twice it does it once. A deal's date is the commercial team's
  (`canManageCommercial`); an enquiry's is brought by whoever may move the booking (`mayBringEnquiry`).
  Neither writes a line of history, as no change of those dates by hand does.
- **A sent proposal is marked, never changed.** `outOfDate` on the proposals desk, a deal's proposals and
  `GET /enquiries/:id/out-of-date` is worked out as they are read, with one statement for a whole page:
  the version the client has was made for a day on which its event has no hold and no confirmed booking, or
  for one of its days while the record that the next version takes its day from says another day (`isOutOfDate`).
  It goes when a version for the right day has been sent, or the booking and that record are put back. Where no hall is
  held on the record's day, the version may be right and only the record wrong: then the desk offers to bring the
  record back, and no new version (`needsNewVersion`). Nothing of
  it is stored, and the client's page says nothing of it. Starting the next version does change that page
  ("Changes were asked for on this version"), and the desk says so before the press.
- A version from before each kept its own day is read off the deal's date, else the enquiry's.
  `leftBehind.showing` and `outOfDate.readsIt` say so, and both pages say it before the press.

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
5. Confirming where the venue has a rule: the rule's row, then every proposal the booking could
   rest on, by id, then the card payments of their deposits, by id. Whatever changes a fact of
   theirs holds one of them, so none changes until the confirmation is kept. The proposals are held
   `FOR NO KEY UPDATE`, so that of two confirmations on one of them the second reads what the first
   kept; the others `FOR SHARE`.
6. The enquiry.
7. The events, by id (`syncEventStatuses`).

Bringing the dates along holds every booking of the event `FOR SHARE`, its holds by id and then the others by id, then the enquiries by id, then the deals by id.

A change reads the booking first to learn its rooms, takes 1 and 2, and reads it
again under its lock. When the booking has moved meanwhile, `LadderMoved` rolls
back to the savepoint, which gives those locks up, and it begins again, three times at
most, then answers `BOOKING_STATE_CHANGED`. A change that PostgreSQL ends to break a
deadlock begins again in the same way; a step (`transitionBookingCore`) ended so is answered
`BOOKING_STATE_CHANGED` at once, and a new booking `RETRY`. An owner of the transaction that locks the
booking itself (a decision being carried out) calls `lockLaddersOfChange` before it
does.

## A decision date comes before the booking

`decisionAfterStart` (`packages/types/src/booking.ts`): a hold is decided no later
than it starts; the same moment is allowed. A new hold is refused by its schema, at
the field. A stored one is judged by `refuseLateDecision`
(`services/decision-date.ts`, `DECISION_AFTER_START`, 400) only when one of the two
dates changes, so a hold stored late from before the rule can be read and edited in
every other way. The refusal names both moments by the venue's clock.

## A new hold by the venue's rule

A venue may say how long a client has to decide, at what time of day that ends, what is done
next and how many days before the decision, and whether a date on a Saturday or a Sunday is the
Friday before instead. Its administrators and managers set it in Venue settings, under Holds
(`services/hold-rule.ts`, one row of `venue_hold_rules`, saved over the revision the page showed);
whoever reads the Diary reads it. No row, or an empty one, is a venue without a rule, and its form
is filled in by hand. No number of ours is ever in the venue's form: an example stands beside a field.

- **The rule fills a form in and does nothing else.** `POST /bookings`, `/bookings/from-enquiry`,
  a move and an extension never read it: a hold keeps what the person saw and sent. A change of the
  rule changes no hold, and nothing lapses or is sent by it.
- **The dates are counted in one place**, `ruledDecision` and `ruledNextStep`
  (`packages/types/src/hold-rule.ts`), which Venue settings uses too, for what it says a hold placed
  today would get. Days are the venue's calendar days on its own clock, so 12:00 stays 12:00 across a
  clock change. A decision is never later than the day before the booking starts, a next step never
  after its decision, and neither is ever in the past: where the rule gives no moment still to come
  there is none, and the form says why the field is empty.
- **In the form** (`pages/diary/lib/hold-rule.ts`, `BookingDrawer.tsx`) they are worked out from what
  it holds and never written into it. So a date nobody touched follows the booking's start, a field
  that somebody changed is theirs from its first key, and the next step is counted back from the
  decision as shown, whoever gave it. One line above the fields says where they come from.
- **The form never waits for the rule** (`hooks/useHoldRule.ts`). It is asked for with the enquiry, or as
  a new form opens, and never by the Diary itself. One that comes late fills in only what is
  untouched, in room that is kept for its line, so nothing moves. After 15 seconds, or an error, the
  line says that the details are the person's own to fill in. It is asked for again when the page is
  come back to, until there is one: a rule that has filled the form in stays as it was read. An API
  older than the rule answers 404, and the form is as it was before there were rules.
- **A new booking's buttons stand at the drawer's bottom edge**, over what scrolls, with the dates that
  will be kept in one line above them (`.diary-drawer-foot`). An open booking's stay after its fields.
  A form from an enquiry opened with a finger takes the keyboard itself and not its title, so that a
  phone's keyboard does not come up over the button; with a mouse it is the title, as ever. A notice
  about the last booking goes as a new form opens, unless it still offers an Undo.
- Whoever may set the rule and opens the form at a venue without one is told once, on that device, that
  there can be one. That is an administrator: a manager sets the rule and does not write the Diary.

Both rules a venue sets for itself share one section of Venue settings
(`components/dashboard/venue-rule/VenueRule.tsx`): reading, saving over what was read, a colleague's
newer rule, an answer that never came, and turning off. A third brings its words and its fields to it.
What is typed into the rule for holds is kept like any desk's words (`desk-words.ts`) until it is saved
or let go with Cancel: Escape and another desk take nothing. What the rule comes to is said aloud a
second after the typing pauses, not at every letter.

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
- `confirm-by-rule-postgres.test.ts`: the rule at both transports, what is kept, who is told, and a
  confirmation beside a deposit taken back in the same moment. `confirm-rule-postgres.test.ts`: who
  sets the rule. `confirm-rule-table-postgres.test.ts`: what the database refuses by itself;
  `confirm-rule-migration.test.ts`: that the migration says so, and gives no venue a rule.
- `packages/types/src/__tests__/hold-rule.test.ts`: the dates a new hold gets, as a table of real days,
  both clock changes, a leap day and the turn of the year among them. `hold-rule-postgres.test.ts`: who
  sets the rule and who reads it, two saves at once, and a hold placed while the rule changes.
  `hold-rule-table-postgres.test.ts` and `hold-rule-migration.test.ts`: as for the rule above.
  `BookingDrawer.hold-rule.test.tsx`: the form, with a rule, without, and with one that comes late.
- `moved-date-postgres.test.ts`: what each role is told of a move at both transports, the press that brings
  the dates along, and the mark; `DiaryBoardPage.left-behind.test.tsx`, `ProposalsDesk.out-of-date.test.tsx` and
  `EnquiriesOutOfDate.test.tsx`: what the pages say.
- `services/hold-hygiene.test.ts`, `hold-promotion.test.ts`,
  `services/calendar-conflicts.test.ts`: the rules without a database.
- `ws/diary-live.test.ts`, `socket-identity-postgres.test.ts`: what the live
  channel asks, and who stops hearing.
