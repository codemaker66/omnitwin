# T-1022: what became of a press on the floor, in a loadout and on a deal

- Status: In review
- In the pull request that adds this file, on top of T-1003; it lands after it. No database change.
- Impact: 4. Effort: two days. Dependencies: T-930 (`lib/event-day-kept.ts`), T-1001 (`lib/device-answer.ts`), T-1003
  (`dashboard/desk-words.ts`).
- Source: the points that T-930 and T-994 left open.

## What went wrong

- An issue logged on the event-day board after the session had ended was refused, and taken off the tablet again.
- The board said "Synced" before the tablet had answered how many changes wait, and when it could not be read at all.
- A sync sent its rows one after another and waited for each: one request that hung for minutes on a hall's connection
  held up every change behind it.
- What became of a press on the board was said at the top of the page. On a phone that is several screens away from the
  form or the task it was about, and no screen reader was told.
- "Will sync when the connection returns" stayed on the page after the server had answered.
- A photo's caption that did not save was gone from the page, and a deal whose save got no answer was called failed.
- An acknowledgement or an issue's change that got no answer was called not saved.
- The board said "No open issues" while a report waited on the tablet, not sent yet.

## What changes

- **An issue met by an ended session stays on the tablet** and says "Issue saved on this device. Sign in again to send
  it." The next sync the server takes sends it, under the same id. A task's status met by one is still put back, and
  says why: it is one press to choose again.
- **The board says what it knows of the tablet**: "Checking this device…" until it has answered, "This device could not be
  read" when it could not, and "Synced" only for a tablet that answered that nothing waits.
- **A send that has no answer after ten seconds holds up nobody** (`SEND_HOLDS_SYNC_MS`), on the board and on the sheet. The
  sync goes on; the slow row stays on the tablet, is not sent a second time while it is out, and is settled by its own
  answer. On the sheet, rows that no tap is writing go first. The readings either page makes as part of a sync are given
  up after the same ten seconds: one that hung used to hold back every later sync too.
- **"No open issues" is said only when none waits on this tablet either**, and not before the tablet has answered. A report
  held here is counted beside the open ones ("1 more on this device, waiting to sync"), and once only when the board
  already shows it.
- **What became of a press is said where it was pressed**: in the issue form, on the task, on the issue, beside the changes.
  Each place is a status region that is on the page before it has anything to say. Once the server has answered for a
  waiting change, the board no longer says that it waits for the connection. An acknowledgement or an issue's change that
  got no answer may or may not have saved, and the page says that and reads the board again. What is said goes as the next
  press is made, never appears on another event's board, and is brought into view when it stands below the edge of the
  screen. An issue that is resolved or closed leaves its place in the list, so that is said at the foot of the lists. On a
  desk the lists now stand beside the form's column, where they are read, and not in the narrow one of the headings.
- **Each connection to the tablet's store is closed** with the one transaction it was opened for (`lib/idb-cache.ts`).
- **In a loadout**, a caption stays as typed until it is saved or let go. A caption with no answer is judged by reading the
  loadout again, and one written elsewhere meanwhile is said beside it. The words are marked as on their way for the whole
  desk: a person who leaves the page and comes back before the answer sees them being saved, cannot send them twice, and
  sees them saved when they are. One that still waited its turn when its page was left is not sent if the person has
  changed it since. When a loadout cannot be opened any more, the captions written for it are listed, to copy or discard.
- **On a deal**, a save with no answer is judged by reading the deal again: it is called saved or not saved when the deal
  says so, and neither when the deal cannot be read. When the deal holds a colleague's newer value, or stands at a third
  stage, nobody can tell which came first: the page says that no answer came and what stands now, with the person's words
  kept beside it. A note, a follow-up or a draft counts as the one sent only if it is that person's own. A closing counts
  as made when the deal's newest move holds all that was given: its reason, and who won and for how much.

## The stored picture

- `mobile-event-day-acknowledgement-error` is recorded anew by `record-baselines.yml` on the CI runner and was looked at
  beside the one before. What the board says of a lost answer now stands at the head of "Required acknowledgements",
  above the change it is about, and says that nobody can tell. It stood above "Start Mission Control" before, one card
  away from the change.

## Open

- A write that never answers still holds back the later changes on the same loadout's page.
- A loadout's name, its order, a photo's removal and the loadout's own removal said the plain error when no answer came.
  They are looked for in the loadout read again since T-958.
- The server takes a caption over a colleague's newer one without a word. A caption not saved yet hides that newer one until
  it is saved or let go.
- A deal whose value or next step saved after the person had left the desk is not read again on the page they come back to.
  A save from there is refused, not laid over the newer one.
- A new deal whose answer was lost is still called not opened.
- An issue kept on a shared tablet after its sender's session ended was sent, and logged, under whoever signed in there next. Closed
  by [T-1049](T-1049-floor-work-under-its-author.md): it is sent only while its sender is signed in, and the next person is told.
- After Resolve, Close or Acknowledge the pressed button is gone, and the keyboard falls back to the top of the page.
- The rest of what T-930 left open (two tabs of one sheet, a page closed while the tablet's store is silent, a revision
  for each row of the sheet kept by the server) is unchanged.
