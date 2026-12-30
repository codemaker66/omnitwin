# T-934: an erasure also takes a person out of the planner's change history

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the December review of the office's jobs, and a decision of 21 December 2026.

## What changes

The planner keeps a history of the changes made to a layout, with what each one did and what undoes it, so that a layout can be taken back to an earlier moment.
The words of a piece (its label and its note) and the day-of contact stand in it. Until now an erasure left those copies to be read and cleared by hand. It
now takes the person's name and address out of them in the same step as out of the layout, its saved revisions and its sheets, and clears a day-of contact who is
that person, also when only the phone number says so. The nightly pass for records past their time uses the same code.

A change stays in the history, with who made it, what kind it was and when. A label or a note keeps to the length its field holds, as it does on the piece itself.
A change that names nobody is not written at all. A plan open in a browser is told that words have gone, as it is for the layout's own words.

The operator's note says so too (`docs/operations/erasure-requests.md`).

## Left as it is, and known

- A change that is on its way in when an erasure starts is waited for and reworded with the rest, and one sent while it runs is kept once it is done. A plan
  that was open before the erasure can still bring a name back with a change it sends then or later. The note lists it with what is looked at again some days later.
- The frozen copies of a layout beside a phase take no change (T-912), and stay on that note's list.

## Checks

- 3 new cases without a database, for every kind of change that the planner records, and 2 on PostgreSQL through the route that staff use: one for a whole
  history, entry by entry, and one with a planner who adds to it at the same moment. Both are red without the change.
