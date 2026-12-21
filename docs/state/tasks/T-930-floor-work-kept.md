# T-930: work done on the floor is never lost without a word

- Status: built on branch `claude/g23-floor-work-kept`, brought up to date with master (3216a3f3f); to be opened as
  a draft pull request, whose CI runs the full suites, typecheck and lint.
- Impact: 4. Effort: 2 days. Dependencies: T-924 (the goal this slice belongs to), T-803 (staff's own words on the
  event-day board, whose rule for a queued row refused by an older API is kept as it stands).
- Source: findings of the December 2026 review of the hallkeeper sheet and the event-day board's offline queues
  (T-798). The founder's decision of 5 December 2026 sets what a person sees when queued work is refused for good:
  a line names the item and says it was not accepted, with Copy and Discard; nothing is discarded without a press.

## What has changed

- A write to the device's store (IndexedDB) is settled when its transaction commits and fails when the transaction
  is aborted. Before, it was settled when its request succeeded, and a store that was full reported it only after
  that, so a write that was thrown away could still be called saved.
- A browser without IndexedDB kept the queues in the page's memory and still said work was saved on the device. The
  store now says it does not outlast the page, and the queues for ticks, task statuses and issues refuse it. The
  sheet puts the check back and says it could not be saved; the board keeps the issue's words in the form, or puts
  the task back, and says it could not be saved on this device. A change the server takes is saved as before.
- Hallkeeper sheet: a tap is written to the device before its request is sent, so a tablet locked in a dead spot, or
  a sheet closed or discarded while the request is on its way, leaves the tick for the next sync. While it is being
  sent it is not counted as waiting, and a sync does not send it beside itself. Clearing a tick from the device once
  the server holds it compares and deletes in one step: a newer tick for the same row, written meanwhile by a later
  tap or another tab, stays queued and is sent next. A replay clears its tick the same way.
- Event-day board: the issue form is cleared only while it still holds the words that were sent, so what is typed
  while a report travels stays in the form. An issue is written to the queue's store before it is sent, as the very
  row the queue keeps after a failure, and cleared once the server has answered. The board sends what waits on the
  device as it opens, on a device that keeps work between visits, as the sheet already does.
- Queued work the server refuses for good (a 4xx that no later try can change) used to be cleared without a word.
  Both pages now set it aside on the device first, then clear it from the queue, and name each item in one line:
  what it was, that it was not accepted and is not saved, and that it stays on this device until it is discarded,
  with Copy and Discard. Copy shows the words where the device cannot copy. Nothing else removes it. Work refused
  under someone who did not make it waits in the queue for its author and is named to them.
- Event-day board: a task status pressed in this tab clears a row another tab queued for the same task only when that
  row was queued before the press, read from a stamp that never runs backwards on the device (kept where every tab
  reads it), not from the clock alone. Rows queued before rows carried the stamp are judged by their time, as before.

## Decisions

- The rule held with T-803: `keepsQueuedRow` and `refusedStaffWords` keep their shape and body. A queued row that an
  older API refuses for the wording of its detail or note waits, and is never set aside; a test of this change pins it.
- The new store of refused work is a database of its own per page, apart from the queues, so a page from before this
  change never reads it.
- The new cases are in test files of their own. The board's existing suite mocks the whole queue module and runs on a
  device without IndexedDB, so the board's new calls live in modules it does not mock, and its sync on opening runs
  only on a device that keeps work.

## Checked

- Each behaviour's new cases were run on the code before its change: 11 of the sheet's 14, 16 of the board's 21, 6 of
  the 7 write-commit cases and 2 of the 3 queue cases failed there (the rest are guards that hold before and after),
  then all passed with the change.
- On the branch before the last merge of master, these files passed locally: the sheet's and the board's new case
  files (14 and 21 cases), the write-commit and queue case files, the tick queue, the event-day queue, the device store,
  the sheet's offline-queue, main and release suites, the floor plan, and the board's existing suite (289 cases).
  The Day Board suite and the rest of the dependent files did not finish locally; CI runs them.
- Planted faults (a small change to the fixed code that should bring each defect back, one per behaviour) are listed
  in the pull request; they have not been run yet.
- Typecheck and lint of the changed packages are left to the pull request's CI.

## Open

- An older offline tick replayed from one device can undo a colleague's later tick made on another: the server keeps
  the last write it hears for a row and has nothing to compare. Closing it needs the progress API to say what each
  row's tick was pressed against and refuse a replay whose row has moved on (as task statuses do with their expected
  status). That is a product decision and an API change; not built here.
- A row the page's own schema refuses (written by another version of the page) still waits in the queue, counted as
  pending but not named, as T-803 left it on purpose. Naming it without letting it go is a product decision.
- The Day Board's queue of facts about a room (`use-slot-observations.ts`) does not yet say when the device cannot
  keep work. It is outside this slice.
- Two tabs of one sheet can still send the same row's ticks side by side; the server keeps the one it hears last.
  Neither tab now clears the other's newer tick.
- Stills are owed at desk and phone sizes: the sheet with one and with two refused lines, and with the words shown
  where the device cannot copy; the board with a refused issue, a refused task status and an issue that holds a
  character that cannot be stored.
