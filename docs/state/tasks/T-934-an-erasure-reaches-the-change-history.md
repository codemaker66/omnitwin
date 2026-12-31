# T-934: an erasure also takes a person out of the planner's change history

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the December review of the office's jobs, and a decision of 21 December 2026.

## What changes

The planner keeps a history of the changes made to a layout, with what each one did and what undoes it, so that a layout can be taken back to an earlier moment.
The words of a piece (its label and its note) and the day-of contact stand in it. Until now an erasure left those copies to be read and cleared by hand. It
now takes the person's name and address out of them in the same step as out of the layout, its saved revisions and its sheets, and clears a day-of contact who is
that person, also when only the phone number says so. The nightly pass for records past their time uses the same code.

**A name left half typed goes too.** The planner saves a note while it is typed, so a rest of half a second inside a name leaves "Next to Isla Er" in the
history, one change before the whole sentence. Such a beginning is taken out of the history and of the layout's saved revisions, where the history shows that the
same words went on to the whole name. The first name alone is left, as everywhere else, and so is a beginning that is another client's own full name.

A change stays in the history, with who made it, what kind it was and when. A label or a note keeps to the length its field holds, as it does on the piece itself.
A change that names nobody is not written at all. The layout's count of removals goes up by one, by which a plan kept as one document will be told that words have
gone; the planner of today does not ask for it.

A day-of contact in the history or in a saved revision is found in any case also where the database lowers no letter with an accent.

The operator's note says so too (`docs/operations/erasure-requests.md`).

## Left as it is, and known

- A change that is on its way in when an erasure starts is waited for and reworded with the rest, and one sent while it runs is kept once it is done. A plan
  that was open before the erasure can still bring a name back with a change it sends then or later. The note lists it with what is looked at again some days later.
- A full name typed all in capitals inside a sentence stays, in the history as in every other text. The note lists it.
- The frozen copies of a layout beside a phase take no change (T-912), and stay on that note's list.
- The layout is held while its history is reworded. With 2,000 changes that all name the person that took about two seconds on one PC when each held a few pieces, and
  thirty when each held a whole room; a save of that layout waits for it.

## Checks

- Without a database: every change to a piece that the planner records, a restore among them; a label, a note and a group's id at the length they may have; and names
  left half typed, with those of other people beside them.
- On PostgreSQL, through the route that staff use: a whole history, entry by entry, with the event details in it; somebody without a telephone number; names left half
  typed, in the history and in the revisions; and a planner who adds to the history at the same moment. Each is red without the change.

## Going back

A plain revert. What was reworded stays reworded; nothing else depends on it.
