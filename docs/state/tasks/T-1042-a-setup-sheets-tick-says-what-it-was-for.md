# T-1042: a tick on the setup sheet says how many, for which event and against what

- Status: In review
- In the pull request that adds this file. Server, database (migration `sheet_tick_facts`, additive) and web. No setting changes.
- Impact: 4. Effort: large. Dependencies: T-1049 (whose work waits on a device), T-1045 (what the open sheet says it knows).
- T-992, the ticks of one layout waiting at two addresses, is answered by this change.
- Source: faults on the project's own list, each read again on the current code before it was taken up.

The setup sheet is a list of rows, "Round table × 12", and each is ticked by whoever sets it. The ticks are shared: the office reads
them on the Day Board, and paper goes into the room.

## What went wrong

- A row's tick stood for the row and not for its number. Two round tables were set and ticked, the plan went to twelve, and the
  sheet, the paper and the board's count still called the row done.
- A tick made with no connection was sent hours later whatever had happened since. A colleague who had cleared the row in between
  was overruled without a word, because clearing left nothing behind to be read.
- A tick that waited for a dinner that was then cancelled was given to the next event of the same layout.
- The printed copy counted what only that tablet knew.
- A sheet whose ticks did not come stayed on "Loading sheet…", its room and its words with it.
- Waiting ticks left the device only from an open setup sheet. Whoever put the sheet away and stood at the Day Board sent nothing.
- One layout can be opened with its event and without. Ticks that waited at both addresses for one row went in the order of the
  addresses, and the older word could be the last.

## What a tick says now

- **How many.** It keeps the number that the row read. When the number changes the row is open again, on the screen, on paper and in
  the board's count, and says "2 were set. Now 12." The next press sets it at the new number. One rule decides it for all of them
  (`tickStandsFor` in `packages/types/src/hallkeeper-v2.ts`). A tick with no number, from before this or from an older page, stands
  as it did. A sheet that was open before the plan changed cannot say which of two numbers is the plan's: where somebody ticked the
  row at another one after it was opened, it says "Checked at 12 at 14:32, after this sheet was opened. Open the sheet again to see
  which number counts now.", on the screen and on paper. No press on that row goes until the sheet is read again, and a tick that
  waited on such a sheet is not sent but named to its author.
- **When, if it waited.** A tick that waited on a device says when it was pressed, and the server keeps the last clearing of each row
  with who and when (`hallkeeper_unticks`). A tick pressed before that clearing is refused, both in one transaction. The sheet leaves
  the row clear, says "Graham cleared this row at 14:32, after you checked it here at 14:02", and sends it only on a press. A tick and
  a clearing that waited are both kept at the moment they were pressed, not when they arrived. A tick whose row was given another
  number after it was pressed is not sent: its author reads at which number and when.
- **For which event.** A tick made on an event's sheet names the event its checks count on, and the server refuses it for any other. It
  then stays on the device, and is said on its sheet with a press to give it to the event shown or to take it away. It goes by itself
  once its own event is served again. A press made at the moment the event leaves is taken back, and the sheet says so. Where the
  checks count on none, or the sheet was opened with no event, the tick goes where that address leads when it arrives, as before.
- **The newest word on the row.** A row's changes are sent one at a time across both of a layout's addresses, oldest first, and one
  that has a newer word beside it at the same place is not sent over it.

## What else changed

- **Paper** counts and draws the shared ticks alone. A row that this device changed and the server does not have says "Checked here,
  not yet shared" or "Cleared here, not yet shared", and the count says how many of each.
- **The sheet stands first.** Its room, its words and Print are there as soon as it has come. The panel says that the shared checks are
  being read; until they are, no row can be pressed or claims to be unchecked. After fifteen seconds without an answer the sheet says
  so and offers to read them again. A late answer still lands, unless they were asked for again since.
- **The Day Board sends them too**, for the person signed in, by the one sender that every page uses (`lib/sheet-tick-sender.ts`), and
  reads its count again once they are in. Two pages open in one browser take turns at it.
- **The board's requests** can be asked for again at once when they could not be read.

## Beside the API and the pages from before

The migration adds one nullable column and one table and rewrites nothing. The API from before writes ticks without a number and
clears without a record, so what it writes is judged as it always was. A page from before sends neither number nor time nor event,
and is answered as it was. A new page beside the API from before sends what that API passes by, and reads no numbers. The device's
store, its name and its keys are as they were.

What is kept about people: the account of the member of staff who last cleared a row, beside the one who ticked it, as an id, for as
long as the layout and its event are kept ([erasure requests](../../operations/erasure-requests.md)).

## Open

- A tick that waited on a sheet opened before the plan changed is held back only by what the device reads before it sends: where two
  devices send at the same moment, the old number can still take the place of the new one.
- A second tick at the number the row has already is not kept, so a clearing pressed between the two that arrives last takes the tick
  off.
- The sheet on screen is the one that was opened. When the plan changes while it is open, its number is the old one until it is opened
  again, and the paper's own check says that a newer version is approved. It learns of a colleague's tick at the new number when it
  next reads the shared ticks, once a minute: a press made before that is taken at the old number, in the place of his.
- The Day Board does not say that ticks wait on the device; the setup sheet and the sign-out do.
- With no connection, a sheet at one address still draws its own waiting tick though a newer one waits at the other address.
- A waiting clearing from a second tab that lands after a newer tick takes it away: the server holds a tick against the last clearing,
  and not a clearing against the last tick. The sheet asks first where it can see it.
