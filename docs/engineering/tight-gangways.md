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
planner's page recorded. When somebody sends a layout the page records its list
also where it is empty, and the venue reads "No gangway under 1.1 m." A layout
that came without a list reads "No measurement of its gangways came with this
layout.": nobody here knows whether anybody measured it. Both can be approved.
Nothing here says that a width is safe or meets a rule: the words are what was
measured, what the guidance names, and who decided what.

**A page that is behind sends nothing.** A layout can be saved elsewhere after a
page last read it. That page then writes no list over the newer one, and a layout
sent from there does not go: the page says so and offers the newer version
(`LayoutChangedElsewhereError`, and the way out that a refused save has). The
revision moves with a save of the pieces alone, so the list, the picture and
sending itself never put a page behind.

## One gangway, many places

The planner lists places: nine tables along a wall are nine. The desk shows ways
along a wall, by the side in the place's id (`gangwayKeyOf`) and not by its name,
because outside the Grand Hall every side is called "the wall". One press decides
every place of one gangway and writes a row for each, in one transaction. A
gangway can be opened and one place decided apart. No press decides a whole room.

"1a" and "the wall (2)" are numbers on the desk's plan and stand only beside it.
A sheet and a message say what a place stands between, in the planner's words:
"between the door wall and Table 11's chairs" (`gangwayBetweenWords`, the one place
that says it). A table without a number is "the round" there, because nothing
better is known. Places decided alike and without a note share a line of the sheet,
which names three tables at most, the narrowest place's first. A place with a note
has a line of its own.

The mark of a place along a wall is the floor that the planner recorded. Of a
middle gangway that floor is where the gangway is planned, and a table may stand in
it. So its mark is worked out on the desk, from piece to piece across the gap
(`gangway-marks.ts`): the planner names the two pieces that stand closest first. The
recorded floor stays as it is, because a decision holds by it.

## When a decision stands

The last decision on a place stands while the place is as wide as it was (5 cm)
and where it was (1 m): `gangwayDecisionHolds`. So a layout that was sent back for
one wall is not asked about the others again, and the desk says of such a decision
which version it was made on and how wide the place was there. The sheet says it
too, where the width as it is written is another: "Accepted at 0.90 m by …, on
version 1." A place that changed waits again.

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
  What was said of it, an open form and a note that is not saved keep their gangway or
  place on the page, also where a colleague has decided all of it by now: the person
  presses again, about the places as they stand, or lets the note go.
- The `Idempotency-Key` makes a press once. A page whose answer was lost finds its own
  key on the decision (`press`, on the reader's own alone) and says what became of it.
  Not found, it may still arrive: the page says that nothing is saved so far, and a later
  reading that has it says so.
- Presses made faster than a slow line answers wait their turn on the page and go one after
  another (`use-review-gangways.ts`). None is dropped without a word: where the layout has
  moved on, the ones that waited are not sent and are named. The page offers no approval while
  one is on its way, and the browser asks before the page is closed over it.
- A row is never edited or deleted, but for its note, which an erasure or the nightly
  note removal can take out, there and in the message that took it to the planner
  (`configurations.review_note`, `configuration_review_history.note`). It goes with its
  layout. `snapshot_id` has no foreign key:
  an archived layout's older versions are tidied away while the decision still stands.

## Who reads what

| Reader | What |
| --- | --- |
| The venue's staff, managers and administrators | Everything, and the presses while the layout is submitted or in review |
| A hallkeeper | The same on the approved sheet; no press |
| The layout's owner from outside the venue | Nothing decided until the venue has answered, nor of a layout that they took back before it did; then the decision, its note and when, "by the venue" |

The setup sheet, its print, the PDF and the day's PDF list the gangways with who
accepted each and the note. The planner's panel says in one line beside the venue's
answer how they were left. "Ask for changes" and "Reject" open with the notes of what
was refused or is to be changed already written, each after what its place stands
between. A note that does not fit in the message is left out whole, and the form says
which.

## Before you change it

- Whatever reads an approved sheet reads it through `sheetAsServed`, or lays the
  decisions over the list itself, as the day's PDF does. A raw version's list has none.
- Removing or moving a piece takes the list out of a layout that is saved as one
  document (`plan-document-write.ts`): the next one sent is measured anew, or reads as
  one that came without a list.
- A decision on a version that is approved already is refused by the table.
