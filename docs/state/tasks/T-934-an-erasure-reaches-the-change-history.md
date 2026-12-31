# T-934: an erasure also takes a person out of the planner's change history

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the December review of the office's jobs, and a decision of 21 December 2026.

## What changes

The planner keeps a history of the changes made to a layout, with what each one did and what undoes it, so that a layout can be taken back to an earlier moment.
The words of a piece (its label and its note) and the day-of contact stand in it. Until now an erasure left those copies to be read and cleared by hand. It
now takes the person's name and address out of them in the same step as out of the layout, its saved revisions and its sheets, and clears a day-of contact who is
that person, also when only the phone number says so. The nightly pass for records past their time uses the same code.

**A name left half typed goes too, where the history shows it typed on.** The planner keeps a note as it is typed, so a rest of half a second inside a name leaves
"Next to Isla Er" in the history, one change before the whole sentence. Such a text is taken out where the very next change of it, on that piece and in that field, by
the same person and within two minutes, carries it on into the whole name; several rests in one name are followed back one by one. It is reworded on that piece alone,
from the change that brought it to the one that took it away, and in the revisions saved in between. Nothing is guessed: a slip, a family name alone, and the same words
on another piece or at another time can be another guest's, and stay. An earlier draft of this change did guess, and took Mark Smith away with Mary Smith.

A change stays in the history, with who made it, what kind it was and when. A label or a note keeps to the length its field holds, as it does on the piece itself.
A change that names nobody is not written at all. The layout's count of removals goes up by one, by which a plan kept as one document will be told that words have
gone; the planner of today does not ask for it.

A day-of contact in the history or in a saved revision is found in any case also where the database lowers no letter with an accent.

The operator's note says so too (`docs/operations/erasure-requests.md`).

## Left as it is, and known

- A change that is on its way in when an erasure starts is waited for and reworded with the rest, and one sent while it runs is kept once it is done. A plan
  that was open before the erasure can still bring a name back with a change it sends then or later. The note lists it with what is looked at again some days later.
- A part of a name stays wherever the history does not show it typed on into the whole of it: with a slip in it, in other letters, a first or a family name alone, wiped
  or undone in the middle, carried on by somebody else or after more than two minutes, or begun before the piece was first saved and finished after (the history knows
  it by another id from then on, and never says which it was). So does one in a revision saved while the planner could not send its history, a half that is another
  client's own full name, and one that stands on that piece today. A plan made without signing in has saved revisions and no history, so nothing tells it there. The
  note says where to look, and for what.
- One guest's words can be lost: the name of somebody who is no client, typed on a chair and carried on there within two minutes into the erased person's ("Ann Lee",
  then "Ann Leeson"), in the history and in the revisions saved in between. The layout as it stands is never changed for a half.
- A full name typed all in capitals inside a sentence stays, in the history as in every other text. The note lists it.
- The frozen copies of a layout beside a phase take no change (T-912), and stay on that note's list.
- The layout is held while its history is reworded. With 2,000 changes that all name the person that took one to three seconds on one PC when each held a few pieces, and
  about a minute when each held a room of 170; a save of that layout waits for it, and so does a change to another record of that person. Everybody else does not: a note
  of 30,000 letters, which an earlier draft read for half a minute while the whole service stood still, is not read for halves at all.

## Checks

- Without a database: every change to a piece that the planner records, a restore among them; a label, a note and a group's id at the length they may have; and each
  part of what makes a half a half: the same words before and behind it, the next change, the same person, the two minutes, the piece, the field and the layout.
- On PostgreSQL, through the route that staff use: a whole history, entry by entry, with the event details in it; somebody without a telephone number; names left half
  typed, in the history and in the revisions, with a picture behind them too, by hand and in the nightly pass; nine histories with other guests whose names come near, whose
  words stay; a plan with its stored document; a very long note, over which nobody else waits; and a planner who adds to the history at the same moment.
  Each is red without the change.

## Going back

A plain revert. What was reworded stays reworded; nothing else depends on it.
