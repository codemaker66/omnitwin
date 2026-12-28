# T-NNN: a tight gangway is decided before a layout is approved

- Status: In review
- In the pull request that adds this file. Shared types, server and web. One migration that only adds: `0135_gangway_decisions.sql`.
- Impact: 4. Effort: large. Dependencies: T-NNN (the venue changes one line of an approved setup sheet), whose sheet pages it shares.
- Notes that describe it: [tight gangways](../../engineering/tight-gangways.md), [erasure requests](../../operations/erasure-requests.md),
  [who may do what](../../operations/people-matrix.md).

The planner measures the gangways of a layout and sends the list to the venue with it. Until now no page of the venue showed that list, and
a layout could be approved with a place on it that nobody had looked at.

## What the venue can do now

- **See them.** On the reviews desk, under the plan, stands each way along a wall that has a place under the 1.1 m of the guidance:
  how many places, the narrowest, and what stands either side of a single one. Each has a number and each of its places a letter, 1a, 1b,
  and the plan has the same marks: tables that nobody has numbered are all "the round" in words.
- **Decide them.** "Accept it", "Ask for a change…" or "Refuse it…", one press for a whole gangway. The last two need a note. A gangway
  opens to its places, and one can be decided apart from the others. A decision can be changed until the layout is approved. It emails
  nobody.
- **Approve once they are accepted.** Until then "Approve…" says what it waits for and leads to the first one. The server holds to the
  same rule inside the approval itself.
- **Send the layout back with the reasons already written.** "Ask for changes" opens with the notes of what was refused or is to be changed.
- **Set the room by it.** The setup sheet, its print, the PDF and the day's print list the gangways with who accepted each, when, and the
  note left for whoever sets the room. The planner's panel says beside the venue's answer how they were left.

How many presses: a layout without a tight gangway is approved with two, as before. One tight gangway makes three. A dinner for 120 laid by the
planner in the Grand Hall lists nine places on three walls, and takes five.

## The rule it keeps

What was measured and what was decided are two things. The list belongs to the layout and is written by whoever may save it; a state that
comes with it decides nothing. A decision is a record of its own, made by a signed-in member of the venue on one version, never edited and
never removed but with its layout. Nothing is written to the plan, its versions or their hashes.

A layout that is sent again keeps the decisions on places that are as wide and stand where they stood, and says which version each was
made on.

No word of it says that a width is safe, allowed or meets a rule.

## Who

Whoever may approve a layout at the venue: staff, managers and administrators. A hallkeeper reads them on the sheet. The owner of a plan from
outside the venue reads what was decided, its note and when, "by the venue", once the layout has come back: no name, and nothing while the
venue is still looking.

## When it goes wrong

- The same press sent twice decides once. When its answer is lost, the page reads the gangways again and says whether it was saved, that
  it was not, or that nobody can tell because it was decided again since. While nothing can be read it says so, and the next reading
  settles it.
- Where a colleague decided meanwhile, nothing is written, the page says who, shows what stands now and keeps the note that was typed.
- Where the layout was sent again, answered or taken back meanwhile, nothing is written and the page reads it again.
- A note that is being written stays: another review can be opened, the sign-in can expire, and a newer version can come. The browser asks
  before a reload, Sign Out names it, and Escape takes nothing that was typed.
- When the gangways cannot be read, the section says so and offers to try again. The approval is then the server's to refuse.
- An older page beside this server that approves such a layout is refused and says that the approval did not save. A reload shows why.
  This page beside an older server shows no gangways and approves as before.

## Held by

- `gangway-decisions-postgres.test.ts` on a real database: the approval with one waiting, refused and to be changed, a state sent
  with the layout, an approval and a refusal at the same moment in both orders, the same press twice and at once, each refusal, who may decide and
  who reads what, a layout sent again, the sheet, its PDF and the day's print, an erasure and the nightly note removal.
  `gangway-decisions-table-postgres.test.ts`: what the table refuses, whoever writes. `gangway-decisions-migration.test.ts`.
- `gangway-decisions.test.ts` in the types.
- `ReviewGangways.test.tsx`, `gangway-press.test.ts`, `SheetGangways.test.tsx` and `SubmitForReviewPanel.venue-answer.test.tsx` in the web app.

## Left as it is

- The server does not measure by itself. A list that a page did not record is not missed: the layout reads "not measured" and can be approved.
- Outside the Grand Hall every wall is called "the wall". Two of them are told apart by their number, on the list and on the plan.
- A layout that was approved before this change stays approved. Its sheet says that no decision was made on the place.
- The handoff pack does not list the gangways.

## Going back

By a new change that takes the code out and keeps migration 0135's file, its journal entry and the table: a build whose journal lacks a
migration that the database has is refused before it starts. That can be done at any time: a layout is then approved whatever its gangways are,
and what was decided stays on record and is not shown.
