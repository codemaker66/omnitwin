# T-930: work done on the floor is no longer lost without a word in the cases below

- Status: built and joined with master; its pull request's CI runs everything.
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
  The stamp is read and written through localStorage, which two tabs can interleave: it orders one tab's presses, not
  two tabs' (see Open).

Answering an independent review of the branch (21 December 2026):

- Hallkeeper sheet: each tap is kept with an id minted when it is made, and a tick is cleared or compared by that id,
  so a later tap sharing the earlier one's millisecond and state is never cleared in its place.
- Hallkeeper sheet: a sync does not take a tick as already done while a tap is still sending for its row, also when the
  tap was made before the sheet was left and opened again; it looks the row up in its turn. A clearing tapped while the
  check before it was on its way could be read as already done and cleared after its own send failed.
- Hallkeeper sheet: when the server refuses a tap (an ended session, a layout gone), the tick the row held before it
  (a check made with no signal, say) goes back on the device, only while the row still holds the refused tap.
- Both pages: work refused for good under someone else waits for its author when either the person it went under or
  the person signed in when the answer came was someone else.
- Event-day board: a refused change the device could not set aside stays queued and unsent, instead of being taken
  for a superseded press at the next sync and cleared.
- Hallkeeper sheet: when the read before a sync is refused because the layout is gone (404), its ticks are set aside
  and named, also on the sheet's own page when it cannot load, instead of being skipped at every sync.
- Event-day board: a queued task status refused because the task was changed elsewhere first (409) is set aside and
  named to whoever pressed it, while the board shows the task as the server has it.
- Event-day board: an issue written to the device before its send waits as it is when the send fails; it is no
  longer written a second time, whose failed write could clear the copy already kept.

A device whose store never answers (22 December 2026):

- A browser's store can also never answer: a write that neither commits nor fails, or a database that never opens.
  Because a tick and an issue are kept before they are sent, that silence stopped the sending: the row stayed ticked
  with "Saving shared checks…", the board said nothing, and closing the page lost the work.
- Both pages now wait one second for the device, then send. When the server takes the work, the person is told so as
  on a healthy device, and neither the row's next tap nor the board's form waits for the store.
- When the send fails too and the device has still said nothing ten seconds after the press, the sheet puts the check
  back and the board keeps the issue's words, and each says it could not be saved, as for a store that fails. An issue
  the device had already failed to keep is tried once more after the failed send, and that try ends ten seconds after it
  is made.
- An issue has an id of its own in every browser. One without `crypto.randomUUID` (Safari and iPadOS before 15.4) made
  none, so the issue was not on the device before it was sent, and if the send failed on a silent device the form waited
  without an end.
- What the device kept after its ten seconds and before the send failed is kept: a send can take a minute to fail, and
  the page looks once more at what the device has said by then. An issue is said to be saved on the device, and a tick
  waits, instead of being called not saved and cleared.
- What the device keeps later is cleared by its own id when it lands, and a sync looks each tick and issue up again when
  its turn comes: one that was already waiting for the device neither sends again what the server took, nor sends what
  the person was told was not saved. A sheet or board left before it could say so leaves it for the next sync, a tick the
  server refused after its sheet was left among them; a page closed before the device has answered loses it.
- A device that answers within the second is used as before: the work is on it before it is sent, and is sent once.
- Two presses of one issue end as one. The form can be pressed again while a report is on its way; the same words are the
  same report, but each press asked the device for itself and knew nothing of the other. When the device answered one
  and not the other, the board said both "saved on this device" and "could not be saved", and the issue it had kept was
  left out of every sync while the board stayed open, or was cleared. Once a press has said the issue is saved on the
  device, it is counted and the next sync sends it; a press whose wait ends after that says nothing. Until the server
  has the issue, nothing is cleared from the device for one press while another is on its way, or once the issue is kept
  there: that is asked as the row is deleted, in the same step of the store, so a clearing the device carries out late
  does not take the row a later press counts on. When a press ends, a row another press left is cleared at once. An issue that one press has logged is cleared, whichever press wrote its row, and is not called saved on the
  device by another.
- The same words typed again once a press of the first was logged or kept are an issue of their own, also while another
  press of the first is still on its way, whose answer then leaves the form alone. Before, as in the version this
  replaces, they went under the first one's id, and the server answered with the issue it held.
- An issue called not saved keeps its id while the form holds its words unchanged. When the server had taken it and only
  the answer was lost, pressing again as asked logs it once.
- A sync of the board waits ten seconds at the most for the device to say whether an issue still waits. An issue the
  device does not answer for, or whose look-up fails, stays for the next sync, and this one goes on to the changes
  behind it. Before, the first stopped every later sync of that board, and the second ended the one under way.

Found by running both pages through random orders of events (22 December 2026):

- Hallkeeper sheet: a check called not saved, tapped again as asked and called not saved again, was put back on a silent
  device once that device answered, as the check held before the second tap, and sent by the next sync without a tap. A row
  tapped twice quickly, with neither tap taken, was put back to checked though nobody held the check. Both go back to how
  the row stood before the first of the taps.
- Hallkeeper sheet: once a check called not saved has left the device, the sheet reads the shared checks again. A read
  that had listed the late tick a moment before could show the row checked for up to a minute.
- Event-day board: a press refused after another press of the same issue was logged, or saved on the device, says nothing.
  "Could not be logged. Check the wording and try again." stood over an emptied form.
- Event-day board: an issue pressed twice on a board that was then left is kept when the device recovers between the two
  sends. The first press marked it as kept though the device had nothing, and the second asked the device for nothing.
- Event-day board: a press in the instant between an answer and the emptied form is not a second issue.
- Event-day board: the count of what waits is read again with the board's ten-second read, so it also shows an issue that
  a board left before kept, or a sync of it sent, after this one was opened.

## Decisions

- The rule held with T-803: `keepsQueuedRow` and `refusedStaffWords` keep their shape and body. A queued row that an
  older API refuses for the wording of its detail or note waits, and is never set aside; a test of this change pins it.
- The new store of refused work is a database of its own per page, apart from the queues, so a page from before this
  change never reads it.
- The new cases are in test files of their own. The board's existing suite mocks the whole queue module and runs on a
  device without IndexedDB, so the board's new calls live in modules it does not mock, and its sync on opening runs
  only on a device that keeps work.
- The two limits are named once, in `lib/device-answer.ts`, and both pages use them. One second before sending: a
  healthy store answers in milliseconds. Ten seconds after the press when the send failed: the beat on which the board
  already says it tries again, so the person is still there to do the work again. The second try at an issue counts its
  ten seconds from when it is made, since a send can take longer than that to fail. The sync's look-up of an issue has the
  longer limit too: an issue passed over waits for the next sync, which can be long in coming.

## Checked

- The first round's new cases were run on the code before each change and failed there, then passed with it. Some of
  those failures were not each case catching its own defect: in the sheet's run, later cases timed out behind an
  earlier case's request that never answered, and in the board's run a refusal case failed while waiting for a sync
  that had not yet been built. They show the code before did not pass; they do not prove every case alone.
- The cases added in answer to the review (one per behaviour above, in the same case files and in
  `lib/__tests__/progress-tick-identity.test.ts`) have not been run on the code before their change.
- On the branch before the last merge of master, these files passed locally: the sheet's and the board's new case
  files (14 and 21 cases), the write-commit and queue case files, the tick queue, the event-day queue, the device store,
  the sheet's offline-queue, main and release suites, the floor plan, and the board's existing suite (289 cases).
  The Day Board suite and the rest of the dependent files did not finish locally; CI runs them.
- The cases for a store that never answers (22 December): 15 of the sheet's 16 and 11 of the board's 12 failed on this
  branch before the change, because nothing was sent or nobody was told, and all pass with it; the last of each (a store
  that is slow but answers in time) holds before and after, as do the cases for a healthy and a failing store. With the
  first limit taken out the same 26 fail; with the second, 6 and 5; the controls pass with either.
- The case for a sync of the board that was already waiting for the device: before the board looked an issue up again,
  the issue called not saved was sent once an older task status had been answered. It is not sent now. Driven in
  Chromium with a real store kept silent, the person pressing again as asked: the server held the issue twice before,
  and once with the change.
- The three cases for an issue in a browser without `crypto.randomUUID` (the cases take the function away) and for a
  second try that is never answered failed before the change, the first with nothing on the device, the others with the
  form still waiting and nothing said, and pass with it.
  In Chromium, with a real store kept silent and no connection, the form was still waiting twenty seconds after the
  press before the change in both; with it the words were given back about 10.1 s after the press, and nothing was left
  on the device once the store had answered.
- Both pages were driven in Chromium with a real store made to stay silent, the API answered by the test: work was sent
  about 1.0 s after the press, the person was told about 10.0 s after it when there was no connection, and nothing was
  left on the device, or sent again, once the store had answered.
- The cases for two presses, the kept id and the sync's look-up: ten of the fifteen failed on the board as it was
  before these three changes, and all pass with them. The other five hold before and
  after: they pin what the changes must not undo.
  In Chromium, with a real store: before, an issue the board had called saved on the device was gone from the form, the
  device and the server, one already logged was then called saved on the device, one pressed again as asked stood twice
  on the server, and an issue behind one whose look-up was silent or failed (the test made that one read do so) was not
  sent. With the changes the first is counted and sent, the second stays logged, the third stands once, and the issue
  behind is sent.
- Nothing ran in Safari or on an iPad.
- On GitHub's runners, on this change joined with master (hosted run 51099682291): the six case files, on the code before (96 of 125
  cases failed) and on this change (all pass); the web app's whole suite, typecheck and lint of every package; 58 planted faults,
  one decision changed at a time, of which 57 were caught. The one that was not, a board closed before it could say "not saved",
  showed that the stand-in device answered out of the order it was asked in, which a browser's store never does. The stand-in
  keeps that order now, and the case that names the fault catches it. The API's and the shared types' whole suites passed before
  the last fixes of the two pages (run 51095712691).
- Joined with master, five newer cases of the sheet were brought along: three ran on a device with no store, where the queue refuses a
  tick; one expected an older tick to wait beside the untick being sent, which now takes its place; one only followed another's
  request that never ended.
- The lines that name refused work were looked at in a build of this change, its API answered by the test, at 1440 x 900, 390 x 844
  and 360 x 800: on the sheet two, one after Discard, one copied and one the device could not copy; on the board a refused issue, a
  status refused because the task was changed elsewhere, and text that cannot be stored.
- After the eight repairs the whole set ran again, joined with master (hosted run 51162706303): 108 of the 139 cases in the six case
  files fail on the code before this change; all 563 cases of these files and of the existing suites beside them pass; so do the web
  app's whole suite and the types and lint of every package. Of 69 planted faults 68 were caught. The one that was not showed a weak
  case, not a wrong page: its stand-in server went on answering reads in a case called "no connection". The case loses every answer
  now, and catches the fault (hosted run 51166948667, on that head). There the 13 cases written for the repairs also failed on the code
  before them, and the 11 other faults planted in the repairs were caught again.

## Open

- On a device whose store never opens, the sheet still waits for the device's list of ticks before it reads the
  server, so it stays on "Loading sheet…", as it did before this change. What a sync asks of the device on either page
  (but for the board's look-up of an issue), and a task status whose send failed, wait for the store without an end in
  the same way. The first was seen in a browser; the others are read from the code. Not built here.
- A page closed, reloaded or discarded while the device's store is silent loses, without a word, a tick or an issue that
  has not reached the server: the write is asked for only once the database has opened, and a closed page's unfinished
  write is called off, so nothing is on the device. Read from the code and the IndexedDB specification. Not built here.
- Another tab's sync that reads a late tick or issue in the millisecond or two between the device keeping it and its
  clearing can still send it, and one whose clearing fails stays on the device and is sent by the next sync. Read from
  the code. Not built here.
- While one press of an issue is on its way, with the issue on the device, the board can say of another press that it could
  not be saved there. The press on its way has the last word. Not built here.
- When the device kept one press of an issue and answers for the other only after a sync has sent it, that other press's
  row is left, counted as waiting, and sent by the next sync under the same id: the server answers with the issue it
  holds and writes nothing. Read from the code. Not built here.
- An older offline tick replayed from one device can undo a colleague's later tick made on another: the server keeps
  the last write it hears for a row and has nothing to compare. Sending the state a tick was pressed against is not
  enough: a colleague who checks and then clears a row leaves it as it was, and the older tick would still land.
  Closing it needs a revision per row kept by the server under lock, unchecked rows included (they are deleted
  today), which is a database change; not built here. Task statuses accept a move away and back the same way.
- Task presses on the board are sent before they are written to the device (issues are written first): a page closed
  mid-send loses the press. Writing them first, with the original press order compared as a row is replaced, is not
  built here.
- The board's press stamp is ordered within a tab, not across tabs (see above). A shared counter in one IndexedDB
  transaction, kept with each row through its retries, would order them; not built here.
- Refused work is kept under its queue key: a second refusal of the same row or task replaces the first, and Discard
  removes whatever the key holds then. Keys made from each piece of work's own id, with a conditional discard, are not
  built here.
- Refused work is shown by author alone, and work with no author to anyone using the board or sheet on that device.
  Binding it to the event and venue it belongs to (and holding back older records whose venue cannot be known) is not
  built here.
- A sync does not compare the event the server reports for a sheet with the event a queued tick was made for, and
  the progress route does not refuse a write whose event no longer matches. Not built here.
- A live refusal of an issue clears the copy written before its send even when the form no longer holds its words
  (the person typed on, or left the board), so the words are then nowhere. Keeping and naming it in that case is not
  built here.
- A row the page's own schema refuses (written by another version of the page) still waits in the queue, counted as
  pending but not named, as T-803 left it on purpose. Naming it without letting it go is a product decision.
- The Day Board's queue of facts about a room (`use-slot-observations.ts`) does not yet say when the device cannot
  keep work. It is outside this slice.
- Two tabs of one sheet can still send the same row's ticks side by side; the server keeps the one it hears last. A sync
  in a second tab can still take a clearing as already done while the first tab's check is on its way, and clear it; if
  the clearing's own send then fails, it is lost. It takes a lock between tabs; not built here.
- A sheet or board left while a send is out, on a device that could not keep the work, loses it without a word if the
  send fails. On the live version too. No page is left to say it.
- On a phone the board says that an issue could not be saved near the top of the page, out of sight of the form it is
  about, and does not announce it. It is to be said beside the form, in the next change.
- The board's "Issue saved on this device and will sync when the connection returns." stays on the page after the sync was refused,
  above the line that says so. As before this change; it goes with saying the board's words beside the form.
- The sheet that cannot load, with a line that names a refused tick, was not looked at on a screen.
