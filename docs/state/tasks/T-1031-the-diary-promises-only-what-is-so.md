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
- **A date is held only for an enquiry that is still open.** One declined, withdrawn or closed while the drawer was open is
  refused, in words that say which.
- **An enquiry that asks for no date opens with none.** It opened on a made-up evening. An occasion longer than a booking
  can hold is cut to what fits and shown so, where the save used to be refused for it.

**Who can be confirmed next**

- When a hold is let go, the drawer names who becomes 1st option by the rule the API renumbers by, over the whole chain of
  holds that cross one another. Where the board has not read enough to name them, it says that holds move up.
- A hold that moves up while another booking is confirmed over its time is no longer announced as ready to offer: the
  notice says what stands in the way, and there is no email to the client until that has gone.
- "Can then be confirmed" is said only of a hold that no confirmed booking crosses.

**An answer that never came**

- Adding, changing, confirming or ending a booking says when nobody can tell whether it was saved. What was written stays,
  and "Ask again" asks for the same change under the same id: it is answered with what was done, and nothing is made twice.
  A hold made from an enquiry has such an id too. A drawer that has been left says it on the page.
- When the answer to a move on the board is lost, the page asks for that same move once more by itself. If nobody can tell
  even then, it says so, puts the booking back where it was and reads the board again to show where it stands.
- A request to change a booking is given up after thirty seconds.

**Moving a booking**

- One let go outside the rooms, or over a panel, stays where it is and says so. It used to move in time on its own row.
- The question about a confirmed booking names it, and where it stands and would go: the room, the day and the hours.

**Changeovers**

- The gaps between bookings are measured by the API's own rule, from one piece of code. A provisional booking between
  two confirmed ones no longer hides a changeover that is too short, also when it stands across the whole of it, and a set-up
  on another day of the same event no longer counts as part of the booking.
- A gap too narrow for its words is drawn as a small chip, with a mark when the time is too short, so that it is seen on
  the week and the fortnight. An open changeover sheet follows the board, and says when the gap has changed or gone.

**Dates, times and rooms**

- A time that the clocks jump over in March is refused at its field. It was saved an hour later than it said.
- A start moved past the end that stood, or an end moved before the start, is said at the field. It was answered "Validation failed".
- Today, the line for now and the times said on the page follow the server's clock, also on a computer whose own is wrong.
- "Go to a date" lists a hold when a confirmed booking takes only part of its time, and a set-up before its event's hours.
- A venue's rooms show Trades Hall's photographs and guest figures only when the venue is Trades Hall.

**What the board says**

- A booking that has ended opens as a record, with nothing offered that would be refused. One that ends while it is open
  says so, with everything written for it that was not saved.
- A refusal because the room is taken names the booking that has it.
- "Live" is said once colleagues' changes reach the page, "Connecting" before that, and nobody is shown as here while the
  line is down.
- The tray of open enquiries reads past requests that ask for no room, so it says there are none only when there are none.
- Changes that come together are read once. Focus returns to the booking after a save, and pressing a conflict
  finds whichever of its two parts is on the board.

## How it is built

- `packages/types/src/room-occupancy.ts` holds who has a room and which changeovers are measured. The API's conflict check
  and the Diary's gaps both call it. It moved there from `services/calendar-conflicts.ts` unchanged but for one parameter:
  what else may stand between two parts of one event.
- `services/hold-option.ts` judges an option under a lock on the room's options, taken before any row, so two holds made at
  once wait for one another. Only a new hold, or interest made provisional, is judged: two holds swap places one after the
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

## Open

- A change to a hold's option is not judged, nor is a hold that moves to a date where its option is taken.
- Several Diary rules on the server change how bookings are locked and go in a change of their own: a decision date after the
  booking itself, a confirmed booking set back to interest, a hold moved out of a ladder, a booking over a closure.
- The Diary reads and writes times in the United Kingdom's zone. A venue elsewhere needs its own clock on this page.
