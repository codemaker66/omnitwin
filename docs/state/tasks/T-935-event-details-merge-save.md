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
  keeps what was typed and says, in its footer, in the sheet's gold notice: "These event details were changed
  elsewhere after you opened them, in Special instructions and Dietary. Your changes are not saved yet, and are still
  here." (naming the sections that collided), with two choices. "Save mine instead" saves the person's values over the
  collided values only, and every other change made elsewhere stays; while it saves, the button shows the shared
  working indicator and reads "Saving…". "Discard mine and reload" opens the sheet again on what the layout holds. A
  close asked for over a save that collides leaves the sheet open with the choice.
- "Save mine instead" goes over what the person was told of, and nothing else. The refusal says which values collided
  and what the layout holds at each, and the sheet sends those back with the same save. The API writes the person's
  value there while the layout still holds what they were told. If it was changed again, or the person has since
  changed another value that collides, the save is refused again and the notice names every section. The copy the sheet
  opened with stays what the save is merged from until a save lands, so a save that fails leaves nothing behind it: a
  field put back to how it opened is nobody's change, and the colleague's value stays.
- A save over a collision that fails for another reason keeps the notice and its choices. It waits for the day-of
  contact's name, as Save does. Pressed while the sheet is asking whether to save before closing, it answers that
  question. The notice goes once the person has put their own change back and nothing is unsaved.
- Once a save lands, the sheet shows what the layout now holds, a change made elsewhere to a field it left alone
  included, so it never shows an older allergy note beside "Saved at". Anything typed while the save was on its way
  stays as typed, and a close asked for over that save still closes.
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
- The collision is told in the sheet's gold notice, not the red of a failure: nothing went wrong on the person's side.
- The refusal names the collided values rather than sending a new copy to save from. A copy that replaces the sheet's
  own opening copy turns the sheet's untouched text into a change as soon as that save does not land.
- Over a list (phase deadlines, doors), "Save mine instead" puts the person's whole list in place of the stored one, an
  entry a colleague added to it included. The notice names the section and not the entry.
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
- `EventDetailsPanel.concurrent-save.test.tsx` (15 cases). 13 fail on the sheet as it was before; the 2 that pass there
  hold that typing done during a save is kept and that a close asked for over a save still closes. They include a save
  over a collision that fails, and one that collides again.
- The PostgreSQL file is on the list CI must run in full. `required-postgres-suites-check.test.ts` now fails for any
  test file that names a test database, skips without it, and is on no list; it failed until this one was added.
- Every API test file that imports the route or sends it a PATCH, with the list's own (11 files, 239 cases), the platform
  PostgreSQL gate (75 files, 1,109 cases) and the integration gate (49 cases); every web test file that imports the
  sheet, its API module or the new module (73 files, 1,513 cases): none failing. Lint on the changed files and the API
  and web typechecks: clean.
- 39 copies of the changed code, each with one decision removed or inverted (18 in the route, the merge and the list, 21
  in the sheet), each against the new cases after a control run with nothing changed: all 39 caught.
- The new cases ten times over, beside three busy processes: no failure.
- In Chromium, on a production build against a stand-in API, at 1366 by 641 and on a phone: the notice and both choices
  are whole and in the window, also with the close question up; "Save mine instead" is dimmed while the day-of contact
  has no name; once it lands the notice is gone and the footer reads "Saved at".
- Not checked: a screen reader; Safari and Firefox; a live deploy.

## Open

- Merge, deploy and a live check.
- A save that was stored but never answered, typed on in the same field and saved again, is told "changed elsewhere",
  though the change is the person's own. Nothing is lost; saving the same words again goes through.
- A second collision in the same section shows the same words, so the press can look as if it did nothing.
- The remember step's "Reopen the details to see it." can show when the sheet already shows the newer note.
