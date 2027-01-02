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
Where an earlier version did come with a list and had tight places, the desk names it
beside those words: "Version 2 had 5 places under 1.1 m (the narrowest 0.62 m): 4
accepted, 1 refused." (`earlierTightGangways`, one read of the newest such version). A
page that saves the layout without measuring takes the list off, and a room does not get
wider by that. It holds nothing up, and only the venue's own people are told.
Nothing here says that a width is safe or meets a rule: the words are what was
measured, what the guidance names, and who decided what.

**A page that is behind sends nothing.** A layout can be saved elsewhere after a
page last read it. That page then writes no list over the newer one, and a layout
sent from there does not go: the page says so and offers the newer version
(`LayoutChangedElsewhereError`, and the way out that a refused save has). The
revision moves with a save of the pieces alone, so the list, the picture and
sending itself never put a page behind. The send names the revision that is on
screen (`seenRevision`), and the server compares it while it holds the layout: with
another one stored it answers `409 REVISION_CONFLICT` and nothing is sent. The key is
optional. A page from before it names none and is taken at its word, and a server from
before it passes over it.

## One gangway, many places

The planner lists places: nine tables along a wall are nine. The desk shows ways
along a wall, by the side in the place's id (`gangwayKeyOf`) and not by its name,
because outside the Grand Hall every side is called "the wall". One press decides
every place of one gangway and writes a row for each, in one transaction. A
gangway can be opened and one place decided apart. No press decides a whole room.

**The mark is a place's name.** "1b" is the second place of the first gangway, on the
desk, on the setup sheet's plan and beside it, on the PDF and the day's print, and in the
message to the planner, who has the plan that was sent beside it (`editor/SentPlan.tsx`).
It is worked out from the version's own list, by one function for all of them
(`gangwaysOf` and `gangwayPlaceMark`, and `gangwaySpots` for where each is on the floor),
and hangs on nothing else: the order goes by the width as it is written, then along the
gangway. Another version may number them anew, so marks and plan are always of the same
one. "The wall (2)" is said on the desk alone.

A line that begins with its mark says after it what the place stands between, in the
planner's words: "between the door wall and Table 11's chairs" (`gangwayBetweenWords`, the
one place that says it). A table without a number is "the round" there, and two sides with
the same words are left out. Places decided alike and without a note share a line of the
sheet, which names all their marks ("1a, 1c to 1e"). A place with a note has a line of its
own. On a sheet the marks stand on square plates: a round one is a planner's note. The
PDF has them on the brief's plan alone. The small plan beside the setup has no room for
them, so a list that prints on a later page names the page that the plan was drawn on
(`Flow.planPage`): the lines that were changed on an approved sheet stand above that plan
and can put it on the second.

**The marks are one version's.** An answer that sends a layout back stays in the review's
timeline, and once the layout is sent again the plan beside it is another version's. Such an
answer says so of itself: "Its marks are those of version 1." (`gangwayOlderMarksWords`). It
says it only where a line of it begins as we write one (`hasGangwayMarks`), and not of "2
chairs away". Which version a move was about, `GET …/review/history` works out from when each
version was made. Where one between two is no longer kept, nobody can say, and the words are
"the version sent before". Nothing shows an older answer to the planner: they read the last.

The place along a wall is the floor that the planner recorded. Of a middle gangway that
floor is where the gangway is planned, and a table may stand in it. So the gap is worked
out from the version's pieces (`gangway-marks.ts` of the shared types), from the one to the
other: the planner names the two pieces that stand closest first. The recorded floor stays
as it is, because a decision holds by it. Where two plates would lie on each other, on a
note's number or on a name, one stands aside and a line ties it to its place
(`platesApart`).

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
  What somebody is writing for another decision there by then stays open, and they are told
  that the earlier press is saved and that this one is not yet.
- Presses made faster than a slow line answers wait their turn on the page and go one after
  another (`gangway-line.ts`, on the line that other desks share, `lib/press-line.ts`). They are
  kept by the person and the review, outside the panel, so a review that is closed and opened
  again still knows of them. Where the layout has moved on, the ones that waited are not sent and
  are named. While a sign-in is checked they stand still; whoever signs out is asked first, and
  what waits then is not sent under anybody else's name. The page neither approves nor sends the layout back while one is on its
  way, because the message would lack a refusal, and the browser asks before it is closed over it.
- What came of a press is brought into sight and held there (`lib/answer-in-sight.ts`): it stands
  below the buttons, and what a colleague decided meanwhile comes with it and can open the lines
  above. That goes for the gangway or place pressed last, until its person goes on by hand:
  whoever is at the next wall when the answer comes is not taken back. It is held by as far as a
  drawing moved it: a scroll that tells nobody whose it is, the scrollbar's or a screen reader's,
  counts as its person's, also where a part of the answer is still on the screen. A button that
  saves is as wide as what it says while it does, so nothing beside it moves.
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
| The layout's owner from outside the venue | The version that they sent last, from the moment that they send it (`GET …/snapshot/latest`), without the event's hours (`versionFor`). Nothing decided until the venue has answered, nor of a layout that was taken back before it did; then the decision, also where it is taken back later (`venueHasAnswered`), its note and when, "by the venue" |

The setup sheet, its print, the PDF and the day's PDF list the gangways with who
accepted each and the note. The planner's panel says in one line beside the venue's
answer how they were left, and under an answer that sends the layout back it draws the
version that was sent, with the marks. "Ask for changes" and "Reject" open with the notes
of what was refused or is to be changed already written, a line for each, which begins
with the marks of its places. A line stays a line in the email, in its plain text and in the
timeline. While nobody has changed a word of it the message follows what is decided. After
that it is the person's own (`review-message.ts`), and the form says beside it

- what was decided since, and adds it by a press;
- which line no longer stands, and takes it out by a press where it is still word for word as
  we wrote it; one that somebody has changed is named and left alone;
- what nobody can tell yet of a press whose answer never came. It holds nothing back: whoever
  sends it may have read enough.

A note that does not fit in the message is left out whole, and the form says which.

## Before you change it

- Whatever reads an approved sheet reads it through `sheetAsServed`, or lays the
  decisions over the list itself, as the day's PDF does. A raw version's list has none.
- Removing or moving a piece takes the list out of a layout that is saved as one
  document (`plan-document-write.ts`): the next one sent is measured anew, or reads as
  one that came without a list.
- A decision on a version that is approved already is refused by the table.
