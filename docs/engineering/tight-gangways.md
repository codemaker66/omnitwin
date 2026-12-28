# Tight gangways: measured by the planner, decided by the venue

A layout goes to the venue with a list of its places under the guidance's width.
Whoever may approve a layout there decides on each, and the layout is approved
only once every one is accepted.

## Three parts, kept apart

| Part | Where | Who writes it |
| --- | --- | --- |
| What was measured: each place, its width, what stands either side | `configurations.metadata.gangwayReview`, frozen into the submitted version | The planner's page, before a layout is sent (`lib/gangway-review-record.ts`) |
| What was decided on it | `gangway_decisions` (migration 0135), a row for each place and decision | `services/gangway-decisions.ts`, by a press on the reviews desk |
| What a reader is shown | The list with the decisions that stand laid over it, when it is read | `gangwaysAsRead`, `gangwaysOnSheet` |

**A state inside the list decides nothing.** The list is written by whoever may
save the layout, so a "status" that comes with it is dropped wherever it is read
(`gangwaysAsMeasured`). A decision is a row, and its writer is the account that
is signed in.

**The server does not measure.** Which places a version lists is what the
planner's page recorded. A layout whose list is missing reads "The gangways of
this layout were not measured." and can be approved; so can one with an empty
list. Nothing here says that a width is safe or meets a rule: the words are what
was measured, what the guidance names, and who decided what.

## One gangway, many places

The planner lists places: nine tables along a wall are nine. The desk shows ways
along a wall, by the side in the place's id (`gangwayKeyOf`) and not by its name,
because outside the Grand Hall every side is called "the wall". One press decides
every place of one gangway and writes a row for each, in one transaction. A
gangway can be opened and one place decided apart. No press decides a whole room.

## When a decision stands

The last decision on a place stands while the place is as wide as it was (5 cm)
and where it was (1 m): `gangwayDecisionHolds`. So a layout that was sent back for
one wall is not asked about the others again, and the desk says of such a decision
which version it was made on and how wide the place was there. A place that
changed waits again.

A line of the approved sheet that the venue changes later
([paper version check](paper-version-check.md#a-line-that-the-venue-changed))
measures nothing anew and leaves the decisions as they are.

## Held in the database and in the service

- `POST /configurations/:id/review/gangways` holds the layout's row, as every move
  of its review does. So a decision comes before an approval or after it.
- `POST …/review/approve` looks at the decisions inside its own transaction, on the
  version that it approves, and answers `409 GANGWAYS_UNDECIDED` with the list.
- A press carries, for each place, the decision that the page showed. Where another
  stands by now it is refused whole (`GANGWAY_DECIDED_SINCE`), with the list as it is.
- The `Idempotency-Key` makes a press once. A page whose answer was lost finds its own
  key on the decision (`press`, on the reader's own alone) and says what became of it.
- A row is never edited or deleted, but for its note, which an erasure or the nightly
  note removal can take out. It goes with its layout. `snapshot_id` has no foreign key:
  an archived layout's older versions are tidied away while the decision still stands.

## Who reads what

| Reader | What |
| --- | --- |
| The venue's staff, managers and administrators | Everything, and the presses while the layout is submitted or in review |
| A hallkeeper | The same on the approved sheet; no press |
| The layout's owner from outside the venue | Nothing decided while the venue is looking; then the decision, its note and when, "by the venue" |

The setup sheet, its print, the PDF and the day's PDF list the gangways with who
accepted each and the note. The planner's panel says in one line beside the venue's
answer how they were left. "Ask for changes" opens with the notes of what was
refused or is to be changed already written.

## Before you change it

- Whatever reads an approved sheet reads it through `sheetAsServed`, or lays the
  decisions over the list itself, as the day's PDF does. A raw version's list has none.
- Removing or moving a piece takes the list out of a layout that is saved as one
  document (`plan-document-write.ts`): the next one sent is measured anew or reads as
  not measured.
- A decision on a version that is approved already is refused by the table.
