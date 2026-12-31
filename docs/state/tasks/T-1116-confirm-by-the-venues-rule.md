# T-1116: confirm a booking by the venue's rule

- Status: In progress
- Two tables, migration 0129. No setting to change: every venue starts without a rule.
- Impact: 4. Effort: five days. Dependencies: T-943 (payments the venue took itself), T-1115 (signatures and acceptances
  the venue writes down).
- Source: job 9 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): confirm a booking.

## What changes

Whoever confirmed a booking had to know by heart what the venue asks for first, open the proposal, the agreement and the
deposit to see whether it was there, and then find the booking in the Diary. Nothing kept what it was confirmed on, and the
owners of other holds on that room heard nothing.

- **A venue can say what must be on record before a booking is confirmed**: its proposal accepted, its agreement signed, its
  deposit received, or any of them, and whether it may be confirmed without for a reason that is kept. Its administrators and
  managers set it in Venue settings, which says what it will do before it is saved. A venue that sets none confirms as before,
  and nothing is called ready.
- **A booking's drawer shows each thing the rule asks for**, on record or not, the way to the proposal, and who else holds the
  room then. Once it is confirmed the drawer says by whom, when and on what.
- **The drawer says whom a hold is for.** A hold drawn on the board has an event of its own, so no proposal is joined to it. "Join it
  to its enquiry" offers the open enquiries and accepted proposals of the same day first, then a search by name, with both dates
  said where they differ. The press moves the booking to that one's event, says what it did, and can be undone there. The hold keeps
  its option, its owner and its times. Nothing is joined by itself, or because a name is the same.
- **The rule is held where a booking is confirmed**, whichever way it is done. What is missing is said in one sentence, with the
  rule and where to look. Where the venue allows it, the drawer asks for the reason in place. "Confirm this time" in the planner
  says that same sentence as it comes; the reason is given in the Diary.
- **The Diary says which bookings are ready**: in words on the board and in a list beside it. One in a room that the venue has
  closed then is not among them, on the first screen or in a notice; its drawer says what the room is closed for.
- **The first screen after signing in offers the soonest one that is ready** to staff and administrators, with what it rests
  on and who will be told. One press confirms it. A press whose answer was lost says that nobody can tell yet, and goes again
  as the same press. Where the booking has been called off meanwhile it says so, and never that it is confirmed.
- **Whoever holds another option on the room for that time is told**, at a venue with a rule, once the booking is confirmed.
  Nothing is released. The first screen names them only after the press that confirmed it, when that was answered at once. When a
  colleague was first, or the press had to be sent again, it says how many holds a notice went out about: a hold can have another
  owner since, whom nobody told.
- **Whoever may confirm a booking is told once that it is ready**, when the acceptance, the signature or the deposit that was
  still missing comes in. The notice goes when the booking ends or is moved to another day, or when its proposal is for another
  date by then.
- **Job 9 is walked** ([the journeys](T-940-the-journeys.md)): one press from the first screen, read back by a second member of
  staff.

## What stays as it is

- **A venue that has set no rule confirms as it did**, in the minutes of the release too. The migration writes no rule for any
  venue. Without one, confirming reads one row more, finds none, and goes on as before: nothing is asked, refused, kept or told.
  The new API answers only once its migration is applied, and the API before it reads neither table. A new page beside that older
  API shows nothing of this on the first screen or the Diary, says in Venue settings that the rule could not be loaded, and
  confirms a booking as before.
- **Confirming emails nobody**, the client included, and no sentence beside the press says or suggests that the client has been
  told.
- **Every booking that is confirmed stays confirmed.** The migration reads and changes no booking. The rule is asked only when a
  booking becomes confirmed. Setting a rule, asking for more, or turning it off changes no booking, and neither moving nor editing
  a confirmed one asks for it. One confirmed before its venue had a rule has nothing kept of what it rested on, and its drawer
  says nothing about that. One that an administrator makes provisional again, or cancels and puts back, meets the rule like any
  other when it is next confirmed.

## What is kept about people

Two new tables, and no new column on an older one. A venue that has never set a rule has nothing in either.

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `booking_confirmations.exception_reason` | anybody: up to 500 characters in staff's own words, only where the venue allows an exception | taken out whole, on a booking pencilled from the enquiries that go, whatever it says, and on any other booking at the venue where it has the person's full name (in capitals or not) or an address of theirs. `reason_removed_at` says when, and the drawer says that a reason was given and has been removed |
| `booking_confirmations.confirmed_by` | the member of staff who confirmed, by the id of their account | stays. The screens read the name from the account, so somebody who has left the team is still named |
| `venue_confirm_rules.changed_by` | the administrator or manager who set the rule last, in the same way | stays |
| `booking_confirmations.basis` | nobody: the ids, versions and times of the proposal, the agreement and the deposit's request, and the deposit's sums | stays |

- Where the venue keeps the person, for a booking, a contract or a payment, and only their other enquiries go after 24 months, no
  reason is taken out.
- A name written in another way than the person's full name is looked for by hand
  ([erasure requests](../../operations/erasure-requests.md)).
- The two new notices stand in the table of all notices. They hold a booking's title, and the one about a confirmed booking also
  the colleague who confirmed it. An erasure finds them by the booking that their link opens, and takes the person's name out.
- Nothing removes a confirmation by its age.

## Rules

- Nothing is confirmed or released by a clock. A named person presses.
- Staff and administrators write the Diary. Managers and sales see that a booking is ready and who can confirm it, and are given
  no button that would be refused.
- What cannot be read is "not known", never "met": a booking that leads to no proposal, or to two that are accepted.
- A proposal is for the booking on the day its accepted version names, and for its event's bookings on the days that follow one
  another without a gap from there. For a booking on any other date it is not known what is on record, and both dates are said. A
  reason still confirms it where the venue allows one, and what is kept says "not known".
- One deposit never stands under confirmed bookings on two runs of days, also when two are confirmed at one moment.
- A proposal that its client accepted counts as accepted also once the venue has filed it with Archive. One that is withdrawn, or
  whose client has another version before them, does not; a deposit that is on record for it is still said to be.
- Joining and undoing are refused where somebody else has moved the booking since. The event a hold leaves with nothing on it is ended
  and kept, never deleted. An enquiry that is closed, or whose records lead to more than one event, is not offered.
- What a confirmation rested on is never edited or removed, by the pages or by anybody at the database. The one change let
  through takes the reason of an exception out, when somebody named in it asks to be forgotten
  ([erasure requests](../../operations/erasure-requests.md)). Apart from that reason, the two tables hold no name
  and no address.
- A signature that the venue wrote down counts as the client's own does, for the version that was accepted, until it is taken back; so
  does an acceptance. Each is said on the day it was given. One taken back leaves the booking not ready, as a deposit taken back does.
- Received is the Proposals desk's own measure of a deposit
  ([deposits and signatures](../../engineering/deposits-and-signatures.md)): paid as asked, also when a part was given back since.
  The sum shown and kept is what the venue holds now.
- Sums are sent only to those who work with the money.
- How it works inside, and the order of the locks: [the Diary](../../engineering/diary.md).

## Going back

Both tables stay, with what was written in them. An older version reads neither: every venue confirms as before, and what each
confirmation rested on is kept but not shown. A venue that has set a rule should be told, because the older version does not hold
it. The tables can be dropped only while no confirmation is in them.

## Proof

- On a real database: `confirm-by-rule-postgres.test.ts` (over requests and over the Diary's live channel),
  `confirm-rule-postgres.test.ts`, `confirm-rule-table-postgres.test.ts`, `people-erasure-postgres.test.ts`. Every earlier case of
  confirming a booking stays as it was, at venues without a rule.
- The migration's own words, for a database that has it already: `confirm-rule-migration.test.ts`.
- `confirm-rule.test.ts`, `ConfirmRuleSettings.test.tsx`, `confirm-words.test.ts`, `BookingDrawer.confirm-rule.test.tsx`,
  `DiaryBoardPage.test.tsx`, `BoardGrid.test.tsx`, `BoardAgenda.test.tsx`, `ReadyToConfirm.test.tsx`, `WhenRibbon.test.tsx`.
- In a browser: `ready-to-confirm.spec.ts`, with a finger and with a mouse. The journey of job 9.

## Open

- The planner's sentence names the Diary and has no link to the booking there.
