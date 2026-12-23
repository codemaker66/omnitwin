# T-1022: what became of a press on the floor, in a loadout and on a deal

- Status: built on its branch, on top of T-1001 and T-1003; lands after both.
- Impact: 4. Effort: two days. Dependencies: T-930 (`lib/event-day-kept.ts`), T-1001 (`lib/device-answer.ts`), T-1003
  (`dashboard/desk-words.ts`).
- Source: the points left open when T-930 and T-994 were reviewed.

## What went wrong

- An issue logged on the event-day board after the session had ended was refused, and taken off the tablet again.
- The board said "Synced" before the tablet had answered how many changes wait, and when it could not be read at all.
- A sync sent its rows one after another and waited for each: one request that hung for minutes on a hall's connection
  held up every change behind it.
- What became of a press on the board was said at the top of the page. On a phone that is several screens away from the
  form or the task it was about, and no screen reader was told.
- "Will sync when the connection returns" stayed on the page after the server had answered.
- A photo's caption that did not save was gone from the page, and a deal whose save got no answer was called failed.

## What changes

- **An issue met by an ended session stays on the tablet** and says "Issue saved on this device. Sign in again to send
  it." The next sync the server takes sends it, under the same id. A task's status met by one is still put back, and
  says why: it is one press to choose again.
- **The board says what it knows of the tablet**: "Checking this device…" until it has answered, "This device could not be
  read" when it could not, and "Synced" only for a tablet that answered that nothing waits.
- **A send that has no answer after ten seconds holds up nobody** (`SEND_HOLDS_SYNC_MS`), on the board and on the sheet. The
  sync goes on; the slow row stays on the tablet, is not sent a second time while it is out, and is settled by its own
  answer. On the sheet, rows that no tap is writing go first.
- **What became of a press is said where it was pressed**: in the issue form, on the task, on the issue, beside the changes.
  Each place is a status region that is on the page before it has anything to say. Once the server has answered for a
  waiting change, the board no longer says that it waits for the connection.
- **Each connection to the tablet's store is closed** with the one transaction it was opened for (`lib/idb-cache.ts`).
- **In a loadout**, a caption stays as typed until it is saved or let go, each photo keeps its own row while it is added, and
  a save with no answer is judged by reading the loadout again.
- **On a deal**, a save with no answer is judged by reading the deal again: it is called saved or not saved when the deal
  says so, and neither when the deal cannot be read.

## Open

- A write that never answers still holds back the later changes on the same loadout's page.
- The rest of what T-930 left open (two tabs of one sheet, a page closed while the tablet's store is silent, a revision
  for each row of the sheet kept by the server) is unchanged.
