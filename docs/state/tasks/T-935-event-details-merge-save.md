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
  allergy note, or a contact's phone and email. A list (phase deadlines, doors), a piece of text, a number, and a
  block added or removed whole are each one value.
- A field changed on the sheet and elsewhere, to different values, is a collision, and nothing is saved. The sheet
  keeps what was typed and says, in its footer, in the sheet's gold notice: "These event details were changed
  elsewhere after you opened them, in Special instructions and Dietary. Your changes are not saved yet, and are still
  here." (naming the sections that collided), with two choices. "Save mine instead" saves the person's values into the
  collided fields only, and every other change made elsewhere stays; while it saves, the button shows the shared
  working indicator and reads "Saving…". "Discard mine and reload" opens the sheet again on what the layout holds. A
  close asked for over a save that collides leaves the sheet open with the choice.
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
- `metadata: null`, which clears every key, is unchanged. No page sends it.

## Open

- The hosted runs, then merge, deploy and a live check.
