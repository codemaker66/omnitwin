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
  safe but not saved." Under "Saved now" it shows what the layout holds in each field that collided, by the
  field's own title and in the sheet's order, so nobody replaces words they have not seen. It does not say who made
  the change: the API does not, and it may have been the same person in another tab.
- The saved values are in the sheet's own words, never a key or JSON: text as it was written, long text cut to its
  first lines with "Show all"; a contact or a duty lead on one line; each deadline and each door on a line, with its
  times as the sheet's own time fields show them; a box as Yes or No; a Martyn's Law answer as Briefed, Not briefed or
  Not checked; "Now empty" where the value was removed. A value this page cannot read says "Saved, but it can't be
  shown here." Over a whole list, contact or section the notice adds "Either answer replaces the whole list. The two
  are not combined.", and where the person's own is empty, that replacing clears what is there.
- Two answers of equal weight. "Replace with mine" saves the person's values over the collided values only, and every
  other change made elsewhere stays; while it saves, the button shows the shared working indicator and reads
  "Saving…". "Use what is saved" sends nothing. It puts the saved values in those fields and leaves everything else the
  person typed as it was, still to be saved, and the footer says so: "Now showing what is saved in Special
  instructions. Your other changes are not saved yet." Where a saved value does not read, the second answer is "Reload
  the sheet", which says that it drops everything typed.
- While the choice stands it has the footer to itself. The sheet's Save is not offered, because it could only be refused
  again, and Close asks one question in the notice's place: "Close without saving?", with "Keep editing", which goes
  back to the notice, and "Discard changes". A field the person puts back to how it opened, or types the saved words
  into, drops out of the notice; with none left the notice goes and Save is back.
- The keyboard goes to the notice when the save is refused, which is how a screen reader comes to read it, once, and the
  first field it is about scrolls into view above it. Somebody who has gone back to typing is left where they are, and
  the same sentence is said by the footer's status line instead. Once answered, the keyboard goes to Save, or to Close
  when nothing is left to save.
- "Replace with mine" goes over what the person was told of, and nothing else. The refusal says which values collided
  and what the layout holds at each, and the sheet sends those back with the same save. The API writes the person's
  value there while the layout still holds what they were told. If it was changed again, or the person has since
  changed another value that collides, the save is refused again, and the notice shows the newer values and begins
  "These details changed again in the meantime". The copy the sheet
  opened with stays what the save is merged from until a save lands, so a save that fails leaves nothing behind it: a
  field put back to how it opened is nobody's change, and the colleague's value stays.
- A save over a collision that fails for another reason keeps the notice and its choices. It waits for the day-of
  contact's name, as Save does, and the button says so.
- Once a save lands, the sheet shows what the layout now holds, a change made elsewhere to a field it left alone
  included, so it does not show an older allergy note beside "Saved at". The exception is a sheet typed in while the
  save was on its way: what was typed stays as typed, so the sheet keeps its own copy (see Open). A close asked for over
  that save still closes. An answer that does not read as event details leaves the sheet as it is.
- A save that ended with no answer (the connection dropped, or the sheet's fifteen seconds ran out) may be on the
  layout all the same. Until that is known the footer says "Unsaved changes", Close asks first, and nothing is called
  saved. Before the next save, "Save and close" included, the sheet reads the layout again. Each field that save
  changed then goes by what the layout holds: the words sent if they are there, the opening ones if not. So words the
  person has since taken back out are sent as their change and come off the layout. Where somebody has changed one of
  those fields since, the sheet sends whichever of its two values it shows as the person's change, and the notice asks.
  Nothing typed is touched by that read. If it fails, or what comes back does not read, nothing is sent and the footer
  says: "Your last save had no answer, and the layout couldn't be read to check it. What you typed is still here and may
  not be saved: check your connection, then save again." Found stored with nothing left to add, the save is called
  saved, and recorded once in the planner's action log. A save the server answered with a refusal is not read again.
- The write is a conditional update. It lands only while the layout still holds exactly the instructions the save was
  merged onto. If they changed in between (another sheet's save, the allergy note's retention date, a person's
  erasure), the save reads them again and merges again, up to four times. No migration and no new lock.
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
  entry a colleague added to it included. The notice shows the stored list and says that the whole of it is replaced.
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
- The notice and the save after an unanswered one, on the branch rebased onto master c5794143a: 130 web cases in five
  files (the sheet's notice, its saves, the unanswered save, and the two helpers). On the sheet as it was before the
  notice, 31 of its 38 sheet cases fail; the 7 that pass hold what the sheet already did. On the sheet as the notice
  left it, 8 of the 13 unanswered-save cases fail; the 5 that pass hold what it already did (a refusal is not read
  again, typing is never replaced, a fresh opening forgets).
- Against the API's own merge: 12,000 made-up layouts, 7,386 of them refused; using what is saved and then saving never
  collides there again, never writes over the layout's values there, and keeps every other change typed, also with
  another change landing in between. After a save with no answer, 11,912 more: no words the person took back stay on
  the layout, and no colleague's words are replaced or kept without the person being asked. 240 random walks on the
  real sheet (typing, putting back, failures, lost answers, both answers, Save and close, reads that fail): none.
- Every web test file that imports the sheet, its modules or the planner page (88 files, 1,864 cases), lint, and the web
  typecheck of the app and its browser tests: clean. 84 copies of the sheet and its helpers, each with one decision
  removed or inverted: all caught. The new cases ten times over beside three busy processes: no failure. The API's
  side, unchanged, run again on the rebased code: as above, with the 18 planted faults all caught.
- In Chromium, on a production build against a stand-in API, at 1366 by 641, 390 by 844, 320 by 568 and a phone on its
  side, the old notice and the new: both answers stay in the window in every state. At 320 by 568 with a failure said
  above the notice, the saved values shrink to a box of one line that scrolls.
- Not checked: a screen reader; Safari and Firefox; a live deploy; the planner's own Back question beside this notice.

## Open

- Merge, deploy and a live check.
- "Saved at" can stand beside an older allergy note: a colleague changes the note while this person saves another
  field, and this person types one letter while that save is on its way and then deletes it. The layout is right; the
  sheet shows its own copy of the note until it is opened again.
- The remember step's "Reopen the details to see it." can show when the sheet already shows the newer note.
