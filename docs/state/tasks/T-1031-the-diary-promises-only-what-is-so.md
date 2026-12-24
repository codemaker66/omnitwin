# T-1031: the Diary promises only what is so

- Status: In review.
- Impact: 5. Effort: three days. Dependencies: none. No database change.
- Source: a review of the Diary, each point read again on the code of 23 December 2026.

## What it does

**Options and holds**

- **A new hold's option comes from what stands on its date.** The drawer suggested 1st option for a date the board had not
  read. It reads the days around that date now, says who holds the room, and suggests the next free place. While it reads,
  or when it cannot, it suggests none.
- **An option another hold already has is refused.** Two people could each promise a client 1st option for one evening. The
  API judges it where the hold is written, says who has it and which is the next free one. A hold marked as joint still
  shares its place.
- **A hold made from an enquiry is made only while the enquiry is still open.** One declined, withdrawn or closed while the
  drawer was open is refused, in words that say which.
- **An enquiry that asks for no date opens with none.** It opened on a made-up evening. An occasion longer than a booking
  can hold is cut to what fits and shown so, where the save used to be refused for it.

**Who can be confirmed next**

- When a hold is let go, the drawer names who becomes 1st option by the rule the API renumbers by, over the whole chain of
  holds that cross one another. Where the board has not read enough to name them, it says that holds move up.
- A hold that moves up while another booking is confirmed over its time is no longer announced as ready to offer: the
  notice says what stands in the way, and there is no email to the client until that has gone.
- "Can then be confirmed" is said only of a hold that no confirmed booking crosses.
- The Enquiries desk says a hold is behind the confirmed booking that has any of its time, also when it has only part, and
  names that one. With two bookings of the enquiry's own, the one with nothing ahead of it leads. Approve, which writes to
  the client, says the same.

**An answer that never came**

- Adding, changing, confirming or ending a booking says when nobody can tell whether it was saved. What was written stays,
  and "Ask again" asks for the same change under the same id: it is answered with what was done, and nothing is made twice.
  A hold made from an enquiry has such an id too; a viewing is known by its enquiry, room and start. A drawer that has been
  left says it on the page. Until it is known, a new hold keeps the option it was sent with: one that did go through is not
  named as somebody else's. Each time nobody can tell, a screen reader is told again.
- When the answer to a move on the board is lost, the page asks for that same move once more by itself. If nobody can tell
  even then, it says so, puts the booking back where it was and reads the board again to show where it stands. What it says
  stays until it is dismissed.
- A request to change a booking is given up after thirty seconds.
- A changeover time that was saved without the page hearing of it is said to be saved when it is saved again. It was called
  someone else's change.
- A change to a booking that breaks on the server is logged and reported there. It was answered, and nobody else was
  told. One refused because every database connection was in use keeps the one line each such stretch already has.

**Moving a booking**

- One let go outside the rooms, or over anything that covers them (the times along the top, the page's header, a panel, a
  notice), stays where it is and says so. It used to move in time on its own row, or into the room hidden beneath.
- One that a colleague ends, or takes to other dates, while it is being moved is not moved, and the page says so, also where
  ended bookings are shown.
- The question about a confirmed booking names it, and where it stands and would go: the room, the day and the hours.

**Changeovers**

- The gaps between bookings are measured by the API's own rule, from one piece of code. A provisional booking between
  two confirmed ones no longer hides a changeover that is too short, also when it stands across the whole of it, and a set-up
  on another day of the same event no longer counts as part of the booking.
- A gap too narrow for its words is drawn as a small chip, on the week and the fortnight too. One that is too short for the
  room has a mark wherever there is no place to say what the room needs, the day included. Where two such chips would lie
  over one another only one is drawn. An open changeover sheet follows the board, and says when the gap has changed or gone.

**Dates, times and rooms**

- A time that the clocks jump over in March is refused at its field. It was saved an hour later than it said.
- A start moved past the end that stood, or an end moved before the start, is said at the field. It was answered "Validation failed".
- Today, the line for now and the times said on the page follow the server's clock, also on a computer whose own is wrong.
- "Go to date" lists a hold when a confirmed booking takes only part of its time, and a set-up before its event's hours.
- A venue's rooms show Trades Hall's photographs and guest figures only when the venue is Trades Hall.

**What the board says**

- A booking that has ended opens as a record, with nothing to press but Close, and "Open the plan" for those who may. When a
  change to one that has ended since is refused, it says so, with everything written for it that was not saved, also in a
  question that was open about it.
- When the drawer is refused because the room is taken, it names the booking that has it, where the Diary has read it.
- "Live" is said once colleagues' changes reach the page, "Connecting" before that, and nobody is shown as here while the
  line is down.
- The tray of open enquiries reads past requests that ask for no room, so it says there are none only when there are none.
- Changes that come together are read once. After a save the keyboard is on the booking that was changed, or back where a new
  one was asked for, and pressing a conflict finds whichever of its two parts is on the board.
- On a phone the View menu opens on the screen. It opened off its left side, where nothing in it could be pressed.

## How it is built

- `packages/types/src/room-occupancy.ts` holds who has a room and which changeovers are measured. The API's conflict check
  and the Diary's gaps both call it. It moved there from `services/calendar-conflicts.ts` unchanged but for one parameter:
  what else may stand between two parts of one event.
- `services/hold-option.ts` judges an option under a lock on the room's options, taken before any row, so two holds made in
  the Diary at once wait for one another. Only a new hold, or interest made provisional, is judged: two holds swap places one after the
  other, and for a moment both have the same one.
- `services/enquiry-hold.ts` is the hold from an enquiry, out of the route. With an `Idempotency-Key` it is recorded like
  the Diary's other changes. A caller that sends none has nothing recorded.
- A page opened before this change works on the new API as it did, except for three refusals, each with words of its own: an
  option another hold has, a date for an enquiry that is declined, withdrawn, closed or not sent yet, and the drafted email
  for a hold with a confirmed booking over it.
- The calendar's answer carries the venue's slug and a phase's event type, both optional. Until the API that sends them is
  live, rooms show no photograph and a set-up on its own is held against the changeover time for any event.
- On the web the rules live apart from the page: `lifecycle-ending.ts`, `gap-chips.ts`, `open-enquiries.ts`,
  `room-identity.ts`, `go-to-date.ts`.
- The journey that moves a hold (job 5) used to choose its week by the browser's clock. The Diary opens on the server's week
  now, so the hold is on another day of the week the journeys' stack was started in. Its target and its count are as they were.

## Open

- A change to a hold's option is not judged, nor is a hold that moves to a date where its option is taken.
- A time that a client proposes takes the next option without that lock, and so does the renumbering when a hold goes: at the
  same moment as a new hold, two can end with the same one.
- Several Diary rules on the server change how bookings are locked and go in a change of their own: a decision date after the
  booking itself, a confirmed booking set back to interest, a hold moved out of a ladder, a booking over a closure.
- The Diary reads and writes times in the United Kingdom's zone. A venue elsewhere needs its own clock on this page.
