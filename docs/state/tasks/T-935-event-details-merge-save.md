# T-935: an Event details save changes only what that person changed

- Status: in review.
- Impact: 4. Effort: 1 day. Dependencies: none. Built on the Event details sheet as T-881 (#636) left it.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What has changed

Event details is the sheet of instructions for the hallkeeper: special instructions, the day-of contact, access
notes, phase deadlines, accessibility, dietary counts and the guests' allergy note, the door schedule and Martyn's Law
readiness. Two people who each changed it saved over one another. Save sent the whole set of instructions the sheet
had opened with, and the API put it back whole, with no check that it had changed meanwhile, so the later save
silently reverted the earlier one, an allergy note included. A client's sheet that opened filled in from their
remembered allergy note counted as changed, so its save could put an empty note for the hallkeeper back over one the
venue's staff had saved meanwhile.

- The sheet sends the copy it opened with beside its edited copy. The API merges the save onto the instructions as
  stored when it writes, field by field: a field the sheet left alone keeps what is stored, and a field changed only
  on the sheet takes the sheet's value. Blocks are merged key by key, so two people may change a dietary count and the
  allergy note, or a contact's phone and email, and two people who each add the same block keep what each put in it. A
  list (phase deadlines, doors), a piece of text, a number, and a block removed whole are each one value. So is a
  person, the day-of contact or the duty lead, where the two name different people: neither's phone or email is put
  under the other's name.
- A field changed on the sheet and elsewhere, to different values, is a collision, and nothing is saved. The sheet
  keeps what was typed and says, in its footer: "These details changed after you opened them, and what you typed is
  still here, but not saved." Each field that collided is listed by its own title, in the sheet's order, with two
  lines: "Saved now", what the layout holds there, and "Yours", what the person has there. So nobody replaces words
  they have not seen, and the person's own value for a second field is in view too, wherever the field is on the
  sheet. It does not say who made the change: the API does not, and it may have been the same person in another tab.
- The values are never cut short to make room. While the notice stands the sheet reaches nearly to the foot of the
  window and the fields above give way first; in a window too short for the notice (a 320 phone, a phone on its side)
  the footer scrolls as a whole, the answers come after the values, and "More below" shows at its foot while something
  is. A failure of either answer is said under the answers, where the person pressed, and the footer is brought down to
  it, clear of "More below", as far as the answer the keyboard is on stays in sight. "Show all" shows the whole of a
  long value, and of the person's own. Close, the footer's only button while the notice stands, is 44 px tall, as the
  answers are.
- The saved values are in the sheet's own words, never a key or JSON: text as it was written, long text cut to its
  first lines with "Show all"; a contact or a duty lead on one line; each deadline and each door on a line, with its
  times as the sheet's own time fields show them; a box as Yes or No; a Martyn's Law answer as Briefed, Not briefed or
  Not checked; "Now empty" where the value was removed. A value this page cannot read says "Saved, but it can't be
  shown here." Over a whole list, contact or section the notice adds "Either answer replaces the whole list. The two
  are not combined.", and where the person's own is empty, that replacing clears what is there.
- The planner's Back question (T-886) asks after a save with no answer too, as Close does: its guard reads the same
  "unsaved or unknown" state.
- Two answers of equal weight. "Replace with mine" saves the person's values over the collided values only, and every
  other change made elsewhere stays; while it saves, the button shows the shared working indicator and reads
  "Saving…". Either answer that cannot act yet stays a place for the keyboard, so that what it waits for is read
  out. "Use what is saved" sends nothing. It puts the saved values in those fields and leaves everything else the
  person typed or removed as it was, still to be saved (a section the person removed comes back as it is saved; a
  Martyn's Law record they removed gets only the saved value, as the API merges inside it), and the footer says so:
  "Now showing what is saved in Special instructions. Your other changes are not saved yet." Where a saved value does
  not read, the second answer is "Reload the sheet", which says that it drops everything typed.
- While the choice stands it has the footer to itself. The sheet's Save is not offered, because it could only be refused
  again, and Close asks one question in the notice's place: "Close without saving?", with "Keep editing", which goes
  back to the notice, and "Discard changes". A field the person puts back to how it opened, or types the saved words
  into, drops out of the notice; with none left the notice goes and Save is back.
- The keyboard goes to the notice when the save is refused, which is how a screen reader comes to read it, once: its
  sentence, and then the values, which describe it. The first field it is about scrolls into view above it. Somebody who has gone back to typing is left where they are, and
  the same sentence is said by the footer's status line instead. Once answered, the keyboard goes to Save, or to Close
  when nothing is left to save.
- "Replace with mine" goes over what the person was told of, and nothing else. The refusal says which values collided
  and what the layout holds at each, and the sheet sends those back with the same save. The API writes the person's
  value there while the layout still holds what they were told. If it was changed again, or the person has since
  changed another value that collides, the save is refused again, and the notice shows the newer values and begins
  "These details changed again in the meantime". The copy the sheet
  opened with stays what the save is merged from until a save lands, or the layout is read after a save with no answer
  (below), so a save that is refused leaves nothing behind it: a field put back to how it opened is nobody's change, and
  the colleague's value stays.
- A save over a collision that the server refuses for another reason keeps the notice and its choices. One that ends
  with no answer, or with a server error, may have saved the person's own all the same, so the notice no longer shows
  what is saved: it gives way to the failure and to Save, which reads the layout first (below), and "Use what is saved"
  is not offered until that is known. "Replace with mine" waits for the day-of contact's name, as Save does, and the
  button says so.
- Once a save lands, the sheet shows what the layout now holds, a change made elsewhere to a field it left alone
  included, so it does not show an older allergy note beside "Saved at". The exception is a sheet typed in while the
  save was on its way: what was typed stays as typed, so the sheet keeps its own copy (see Open). A close asked for over
  that save still closes. An answer that does not read as event details leaves the sheet as it is.
- A save that ended with no answer (the connection dropped, the sheet's fifteen seconds ran out, or a server error)
  may be on the layout all the same, or still on its way to it. Until that is known the footer says "Unsaved changes",
  Close asks first ("Your last save had no answer, so it may or may not be on the layout. Save and close checks
  first."), a reload or a closed tab asks too, and nothing is called saved. Before the next save, "Save and close"
  included, the sheet reads the layout again. Each field that save changed then goes by what the layout holds: the
  words sent if they are there, the opening ones if not. So words the person has since taken back out are sent as their
  change and come off the layout.
- A reading proves nothing while the save could still land. The API writes a save of Event details within ten seconds
  of receiving it or not at all (below), so where a late landing would leave something the sheet no longer holds (words
  taken back out, or changed again, or a colleague's change in between), the sheet waits until twelve seconds after it
  gave up on that save, saying "Checking your last save first…" beside Save's working indicator, and reads the layout
  again. A reading begun before then is not trusted, however late it answers: it may be older than the landing. Nor is
  part of that save found on the layout: a colleague may have saved the same words, while the rest of it is still on its
  way. A save pressed again with the same words is sent at once: landing late, the lost one would write the same.
- Where somebody has changed one of those fields since, whether the lost save came first cannot be known, nor whether
  the colleague's words were built on the person's. Whichever of the person's two values the sheet shows is sent as
  their change from the other, so the API refuses it and the notice asks. That holds whatever the person types there
  next: their own words again, the old ones, or more, until they choose or type the saved words. Nothing typed is
  touched by that read. If it fails, or what comes back does not read, nothing is sent and the footer
  says: "Your last save had no answer, and the layout couldn't be read to check it. What you typed is still here and may
  not be saved: check your connection, then save again." Found stored with nothing left to add, the save is called
  saved, and recorded once in the planner's action log. A save the server answered with a refusal is not read again.
- The write is a conditional update. It lands only while the layout still holds exactly the instructions the save was
  merged onto. If they changed in between (another sheet's save, the allergy note's retention date, a person's
  erasure), the save reads them again and merges again, up to four times. No migration and no new lock.
- A save of Event details writes within ten seconds of reaching the API or not at all: the time is counted from when
  the request arrives, before its body is read or its sender signed in, and each write runs in a transaction whose
  statements the database ends when the time left runs out, a wait for the row's lock included, and none is begun
  once it has. A save too late to write is answered 503 with "The server was too slow to save these
  event details, so nothing was saved. Save again." and its own code, which the sheet takes as a refusal: nothing to
  read again.
- Saves of the layout's gangway review and its kind of event carry no instructions: they are not checked and never
  refused, and written at the same moment as Event details, every one of them is kept.
- A save of instructions that does not send the copy it opened with is refused (428) and writes nothing. Only a page
  opened before this change sends one. That page shows the API's own words in its existing red notice and keeps what
  was typed: "This page is out of date, so these event details were not saved. Copy anything you typed, then reload
  the page and save again."
- A client who ticks "remember" while saving some other change: the API now keeps the allergy note as stored, and a
  colleague may have changed it since the sheet opened. The sheet reads the note the save's answer names and
  remembers nothing it did not write, with its existing words: "This layout's allergy note has changed since you
  opened it. Reopen the details to see it."

## Decisions

- Merge field by field rather than refuse any save made after any change to the layout: two people changing
  different fields both keep their change, and only a real collision asks the person anything.
- A conditional update rather than a transaction that holds the row while it merges: the layout's row takes no new
  lock order against a review submit or the shared global lock its writes take.
- A save without the opening copy is refused rather than taken whole as before, because an open page from before this
  change would otherwise go on reverting colleagues' notes until it is reloaded. The cost, during a deploy: a page
  opened before it must be reloaded to save Event details, and if the API restarts before the new web build is live,
  Event details saves from every page are refused (nothing lost, the words kept) until it is.
- The collision is told in the sheet's gold, not the red of a failure: nothing went wrong on the person's side.
- Using what is saved no longer drops everything typed and loads the sheet again, because losing typing that did not
  collide is a harm of its own. Each saved value goes into two copies: the draft, and the copy the sheet opened with,
  which the next save is merged from. The two then agree in that field, so the next save changes nothing there,
  whatever the layout holds by then, and cannot collide over it again. Everything else typed still differs from the
  opening copy, and is saved as the person's change. It sends nothing by itself, so the person sees the saved words in
  their fields, and can add to them, before saving the rest.
- After a client uses the venue's allergy note in place of one filled in from memory, the "remember" box stands as it
  would had the sheet opened on that note: unticked, so the venue's words are not remembered as the client's.
- The notice cannot say who made the change, or when. The refusal carries neither, and saying either would need the API
  to send it.
- The refusal names the collided values rather than sending a new copy to save from. A copy that replaces the sheet's
  own opening copy turns the sheet's untouched text into a change as soon as that save does not land.
- Over a list (phase deadlines, doors), "Replace with mine" puts the person's whole list in place of the stored one, an
  entry a colleague added to it included. The notice shows the stored list and the person's own, and says that the whole
  of it is replaced.
- A save that had no answer is settled by reading the layout, and a reading is trusted only once that save can no
  longer land. Without a limit on the API's side no wait would be long enough: a request can wait for database
  connections for up to 20 seconds after its body arrives, and nothing limited how long its write ran. Ten seconds is
  inside the sheet's own fifteen, so a slow server answers "too slow, nothing saved" to a sheet that still waits,
  rather than writing after it has given up; the sheet waits two seconds more than that for the write itself.
- A field a lost save left unsettled keeps the person asked rather than taking a guess at what they meant. The copy a
  save is merged from is worked out afresh from what the sheet shows, each time, so typing their own words again after
  being asked cannot count as putting them back.
- After "Replace with mine" ends with no answer the notice gives way rather than standing beside the failure, because
  what it says is saved may no longer be so, and "Use what is saved" would then put the colleague's words on the sheet
  while the layout held the person's.
- Rolling back: once this API is live the web is not rolled back past this change unless the API is rolled back first.
  The rule and its reason are in docs/operations/deploy-flow-current.md.
- `metadata: null`, which clears every key, is unchanged. No page sends it.

## Checked

On GitHub's hosted Linux runners, from instrument branches that are never merged, on the change's code:

- The cases that pin the change. `event-details-concurrent-save-postgres.test.ts` (8 cases) runs the real route on a
  disposable PostgreSQL with the saves really at once: a held row lock makes each save read the instructions and then
  wait at its write, the race two open sheets run. Two saves of different fields both keep their change; two of the same
  field give one 200 and one 409 naming the section, and the refused one wrote nothing; saving over the collision puts
  that person's value in and keeps the other person's other change. A client's sheet filled in from a remembered note,
  saved over the counts and the note staff had added, keeps the counts, and is refused again when staff change the note
  between that save's read and its write. A write made from outside the route (the allergy note blanked) is merged onto;
  a gangway review and an event kind written at the same moment are kept and not refused; a save without its opening
  copy gets 428 and writes nothing; an older record's missing keys are not taken for changes. On the route as it was
  before, 6 of the 8 fail; the 2 that pass there hold that the gangway review, the event kind and older records are left
  as they were.
- `event-instructions-merge.test.ts` (15 cases): the merge alone, with blocks both people added, two people in one
  contact, Martyn's Law readiness, and what a save over a collision may and may not replace.
- `EventDetailsPanel.concurrent-save.test.tsx` (15 cases at 2b4e74c4a). 13 fail on the sheet as it was before; the 2
  that pass there are "opens again without a notice from before" and "closes when a save asked for on closing lands
  with changes made elsewhere". They include a save over a collision that fails, and one that collides again.
- The PostgreSQL file is on the list CI must run in full. `required-postgres-suites-check.test.ts` now fails for any
  test file that names a test database, skips without it, and is on no list; it failed until this one was added.
- Every API test file that imports the route or sends it a PATCH, with the list's own (11 files, 239 cases), the platform
  PostgreSQL gate (75 files, 1,109 cases) and the integration gate (49 cases); every web test file that imports the
  sheet, its API module or the new module (73 files, 1,513 cases): none failing. Lint on the changed files and the API
  and web typechecks: clean.
- 39 copies of the changed code, each with one decision removed or inverted (18 in the route, the merge and the list, 21
  in the sheet), each against the new cases after a control run with nothing changed: all 39 caught.
- The new cases ten times over, beside three busy processes: no failure.
- The notice, its two answers and the save after one with no answer, on the head rebased onto master 780be7e16: 229 web
  cases in seven files (the sheet's notice, its saves, the unanswered save, closing, leaving, and the two helpers).
  On the sheet as it was before the notice, 37 of 44 sheet cases fail. On the sheet as the previous version of the
  notice left it, 39 of 144 cases fail: a save over a collision that had no answer, a reading begun before a lost save
  could no longer land, words found on the layout that a colleague may have saved the same, a field a lost save left
  unsettled, a removed Martyn's Law record, and a failure said out of sight.
- The API's time limit, on a disposable PostgreSQL (12 cases in the route's file, 49 with the merge and the list): a
  save held past its time at the row's lock, one whose time ran out before it could write, and one held before its
  handler began (the time counts from when the request arrives) each answer 503 and write nothing. On the route before
  the limit, 3 of the 12 fail; on the route before this change, 9 of 12. API importers (11 files, 243 cases), the
  platform and integration PostgreSQL gates, API lint and typecheck: clean.
- Against the API's own merge: 12,000 made-up layouts; using what is saved and then saving never collides there again,
  never writes over the layout's values there, and keeps every other change typed or removed. 160 random walks of the
  real sheet against a stand-in that merges with the API's own module and lets a save land up to ten seconds late, also
  after a dropped connection, judged by their own record ("Saved at" or "No unsaved changes" beside the person's own
  late words; a colleague's words replaced unseen): none. The same walks on the previous version find 2 in 60.
- Every web test file that imports the sheet, its modules or the planner page (90 files, 1,954 cases), lint, and the web
  typecheck of the app and its browser tests: clean. 114 copies of the sheet and its helpers, and 23 of the route, the
  merge and the list, each with one decision removed or inverted: all caught. The new cases ten times over beside three
  busy processes: no failure.
- In Chromium, on a production build against a stand-in API, at 1366 by 641, 390 by 844, 320 by 568 and a phone on its
  side (48 frames, each looked at): every collided field's title and first saved line in view or passed on the way to
  the answers, "More below" while more is below, no answer above a value, and a refused answer's failure in view and
  clear of "More below". Close and both answers 44 px tall or more.
- Not checked: a screen reader (VoiceOver, NVDA); Safari and Firefox; a real phone; a live deploy.

## Open

- Merge, deploy and a live check.
- What the wait for a save with no answer does not cover: a request that a proxy holds and passes on to the API after
  the browser has given up on it; a write whose commit reaches the database more than two seconds after its time ran
  out (a stalled link to the database, or the API's process held up between the write and its commit, which the
  statement time limit does not reach); and time spent in the server's own first hooks before the route counts it.
  Each would need the API to refuse a save the sheet has since moved on from, which would mean a token per save kept
  with the layout.
- After "Use what is saved" the footer names the sections it put saved values in. Where the person changed another
  field of the same section, that change is still theirs to save and the footer says so ("Your other changes are not
  saved yet."), but it does not name the field.
- A colleague who sets a field to exactly what a lost save sent cannot be told apart from that save, by any reading of
  the layout. The sheet waits until that save can no longer land before it trusts either, and then records the change
  in the planner's action log as the person's.
- A save sent again at once with the same words, after one with no answer, settles that one. Should the lost save be
  overtaken by it and land later still, within its ten seconds (only if it reached the database after the second), and
  the person has changed those words again and saved in between, it puts them back. Saves of one layout wait for its row
  in turn, so the first to reach the database lands first.
- "Saved at" can stand beside an older allergy note: a colleague changes the note while this person saves another
  field, and this person types one letter while that save is on its way and then deletes it. The layout is right; the
  sheet shows its own copy of the note until it is opened again.
- The remember step's "Reopen the details to see it." can show when the sheet already shows the newer note.
