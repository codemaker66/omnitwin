# T-1035: what is valid is accepted, and what cannot be done says why

- Status: In review.
- Impact: 3. Effort: three days. Dependencies: none. No database change.
- Source: a review of rules that refused something right, or stated something that was not so, each point read again on
  the code of 23 December 2026.

## What it does

**Valid things that were refused**

- **A room's alignment at a small scale is accepted.** It was called a mirror image, because its size was compared with a
  fixed number and not with its own scale. A mirrored, a flattened and an uneven alignment are still told apart.
- **The rule that makes a web name from a layout's name cuts it at a whole word** and never ends in a hyphen, which the
  database refuses. Nothing uses the rule today: the run that named older layouts went with T-1026.
- **An email address is refused where it is typed when it is too long to be kept** (255 characters), with words that say so.
  It used to pass the form and fail when it was saved.
- **A venue's time zone is right when the calendar itself can use it**, however it is written. A bare offset is refused,
  because it knows no summer time.
- **A scenario with a long name can be opened again.** Its name is shortened where the analytics line has no room for it.
- **The assistant stays on when its model is named with a date.** The dated name has the price of the model itself.
- **Either of the two half past ones on the last Sunday of October can be chosen** for a stock assessment. A time that the
  clocks skip in March is refused with the reason.

**Work that was cut short or waited for ever**

- **A client's conversation and requests wait for a slow answer.** Every five seconds the page asked again and dropped the
  answer that was still on its way, so on a slow line nothing ever came. It now asks again when the last answer is in, or
  after thirty seconds without one.
- **Registering a room's package never waits for its own connection.** Its files are checked on the connection that holds
  the room. Several at once used to take every connection and wait for one more.
- **Submitting a rehearsal and moving a phase of its event never wait on each other.** Both now take the event before the
  phase.
- **The same guest-flow request pressed twice is answered with one replay.** The second used to be an error.
- **A night shift is on the rota on both its days** and opens from either. The second day says where it began.

**Things that were said and were not so**

- **Guest flow no longer draws a straight line across a room that the furniture closes off.** Those guests are left out, and
  the replay's own list says how many. No page shows that line yet, and the last steps to the middle of a group of tables
  can still cross a table. Density is people walking in one place at one moment, a crossing is two guests who are both
  walking, a queue comes from who arrives when, and the average walk leaves out the time before a guest set off. A floor
  too large to work out is refused with its size.
- **A closed issue leaves the event-day board.** Its line stayed among the urgent notes, twice. A change that names no
  status no longer opens an issue that a colleague has just closed. The board carries the newest hundred status lines, and
  looks for its eight notes among all of them.
- **Finishing a pass from the board withdraws the one it takes the place of**, and says so first. That is the supplier's pass
  that opens now, before a newer draft. The board says "Link ready", because making a link sends nothing.
- **A link whose answer was lost no longer reads as a link that was not made**, be it a pass's first link, a new one for a
  pass that has gone out, or one refused at the next press. The sheet says which link the supplier holds may have stopped
  working, and to make the link again. A pass whose own answer was lost is said to be possibly made, and where to look for
  it. The board is read again when the sheet is closed.
- **When the next press would withdraw another pass than the one named before**, such as one that a colleague made meanwhile,
  the sheet names that one first. A pass that was never sent is called that, and not one that stops working.
- **A supplier is sent to the confirmed booking**, never to an option for another day or room beside it.
- **Hours on the rota count once.** A shift over the end of a week gives each week the hours worked in it. All of a
  person's absences on one day are shown.
- **Stock is assessed on the venue's clock**, not on the clock of the device in front of it.
- **The analytics page says "No enquiries" when there were none**, and gives the counts beside a rate at either end of the
  scale, where the stored figure stops. An administrator can read the list of venues again when it failed, and on a phone
  the page no longer runs off the right edge.
- **The handoff page shows the pack that was opened last**, also when an answer to an earlier try comes late, and names the
  approved layout's own version. The pack's own number stands above it.
- **A failed weather refresh keeps the forecast that still reaches ahead**, with that forecast's own time. A chance of rain
  or fog that the middle value beside it contradicts is left out.

**Stock promises**

- The rules that keep a piece from being promised twice had cases for half of what could go wrong in them. They now have a
  case for each way of promising too many or too few.

## How it is built

- `types/guest-flow-replay.ts` looks for a way on a coarse grid first and on two finer ones when that cuts a door off from a
  destination. A replay that was stored before reads back as it was.
- `rota-format.ts` holds the one answer to "which days does this shift touch" and "how much of it is in this week".
- `inventory-window.ts` finds the moments that a time on the venue's clock stands for: one, two in October, none in March.
- `event-day-ops.ts` reads an issue under a lock, in the transaction that changes it, after it has taken the event.
- `sky-service.ts` keeps the last good forecast beside the failure and serves it as far as it reaches. See
  [the note](../../engineering/venue-sky.md).

## Open

- An event in two rooms still shows the tasks of the room whose pack was made last. The board, its page and the
  hallkeeper's day all hold one pack.
- "Setup progress" still counts tasks that nobody ticks on the board, such as a supplier's.
- When two people change one issue, both changes are kept, but the second person is not told about the first. Someone with
  an old page can still open a closed issue again by taking it. The page has to send what it was showing.
- Withdrawing a supplier's pass is still one press.
- The line of a blocked task stays among the urgent notes after the task is unblocked.
- Submitting a rehearsal still holds the layout before the event, where the rest of the product takes the event first.
- A supplier can still hold two passes that open. The board is read once a minute, so a pass that a colleague made in
  between is not the one that the next pass withdraws. The server has to look for it itself.
- An administrator of the platform whose own role at a venue is a client's is still turned away from the dashboard after
  sign-in.
- A pass that was made although its answer was lost is made a second time when it is pressed again. That needs a column.
- When no guest can reach the tables, neither the planner nor the Event Architect says so. The planner draws an empty room,
  and the Event Architect shows its counts as for any other layout.
- The first and the last steps of a guest's walk are not checked against the furniture. The planner takes the middle of all
  tables as the place to sit, so with tables in a block every walk can end with a line through some of them.
