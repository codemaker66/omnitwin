# T-NNN: a hallkeeper decides on a tight gangway

- Status: In review
- In the pull request that adds this file. Shared types, server and web. No migration, no setting, no email.
- Impact: 3. Effort: medium. Dependencies: T-1164 (a tight gangway is decided before a layout is approved).
- Notes that describe it: [tight gangways](../../engineering/tight-gangways.md), [who may do what](../../operations/people-matrix.md).

A tight gangway is the hallkeeper's to accept, refuse or have changed as much as the office's. T-1164 gave the decision to whoever approves
layouts, which is the office. A plan that came in after the office had gone home waited until the morning, or the hallkeeper rang somebody.
This is the other half: the office approves the layout and decides in the same place, and the hallkeeper decides on the gangways too.

## What a hallkeeper can do now

- **Hear of it.** The Day Board has one line while something waits: "2 gangways wait for your decision: Anderson wedding, Saturday 9 January, Grand
  Hall". With several layouts the soonest event is named, and "and 2 more" opens the list. The opened slot of that event says it too. Nothing
  waits: no line.
- **See the place.** The line opens a page with the plan of the version that waits, with the marks 1a, 1b and 2 on it, and the gangways beside it. It says
  whose event it is, its day and room, which version, who sent it and when.
- **Decide.** The presses are those of the reviews desk: accept it, ask for a change, refuse it, a note with the last two. After the last one the page
  says what comes next: "Every gangway is accepted. The office can approve the layout." or "One is refused. The office sends the layout back
  with your note."
- **And nothing else.** Approving a layout, starting a review and sending it back stay with the office. Deciding emails nobody, and the page says so.

The office finds the decisions made, with the hallkeeper's name, on the desk and later on the setup sheet, its print and the PDF. The desk
approves over them as it does over its own.

## What a hallkeeper is given to read, and what not

Of a version that is still looked at a hallkeeper is given what a decision needs: the room, the pieces, the labels on them, the marks, and what
colleagues decided there. The two new answers hold no allergy or access note, no note on a table or chair, no guest, no message, no telephone
number. A case on PostgreSQL sends a plan that has all of these and reads the whole answer for each of them. What a hallkeeper could read of a
layout before its approval by the older pages (the layout itself, its setup sheet, the review's history) is as it was: this change neither opened
nor closed any of it.

A label is what the planner typed on a piece, and is given as it is: without it "Table 8's chairs" is on no table of the plan. A chair's is left
out: the lines name a table and never a chair, and what is typed on a chair is often a guest and what they need ("Mrs Brown, wheelchair").

## When it goes wrong

- The line drops after a press: the page says that nobody can tell yet, and settles it with the next reading. Where it was not saved, it says so;
  pressed again it goes as the same press, so it is saved once, whichever of the two arrived.
- A colleague decides the same place in the same minute: nothing is written over it, and the page says who decided and what stands.
- The planner sends a newer version while the page is open: a press on the older one is refused, and the page shows the newer version and says so.
  Where the newer list has come and the newer plan has not, every press waits and the page says why: a width is judged on the plan it is on.
- The office approves, sends back, or the planner takes the layout back: the page says which, and has no presses.
- A sign-in that ended, or somebody who was taken off the team: the press is refused and the page says that it was not saved.
- The board's line cannot be read: no line. The board says nothing about gangways that it does not know.
- The page beside a server from before this change says that the gangways cannot be decided on this page yet, and who can. The board has no line then.

## What came up on the way

- On the plan of 21 by 10.5 m the marks would be under 12 px on a phone of 320 px, by the numbers. The plan runs to both edges of the screen there.
- The site serves only the addresses that it was told of, and `/hallkeeper/gangways/…` was not one of them: the page would have opened from the
  board, and answered 404 when it was reloaded or opened from a link. `vercel.json` names it now. The layout's id in that address is left out
  of the error reports, as it is in the other addresses that hold one.
- The rooms of the board must not move under a hand. The line keeps to the rule of T-1117: the rooms' first drawing waits for its answer together
  with the one about the requests, two seconds at most, and what comes later finds its place kept.

## What it does not do

- The server still measures nothing by itself.
- Nobody is told by email or by a notice on the phone that a gangway waits: the board says it to whoever opens it.
- A layout whose event is over or was called off is not on the board's line. It stays on the reviews desk.

## What has run, and what has not yet

On hosted machines: the types, the server's cases without a database, `gangways-on-the-floor-postgres` with the suites beside it on PostgreSQL, the
site's cases, the type checks and lint, twenty browser cases with the pictures of the page and the board at 320, 390, 768 and 1440 px, and the
planted mistakes. After them the last small changes: single test files here.

Not run yet: the whole suites, the compared pictures and the production build, which GitHub runs.
