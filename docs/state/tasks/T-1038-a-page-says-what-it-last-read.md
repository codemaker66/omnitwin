# T-1038: a page says what it last read, and a kept warning covers no more than was accepted

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 4. Effort: one day. Dependencies: none.
- Source: ten findings of the December 2026 review, taken by goal 23 ([T-924](T-924-the-house-behind-the-room.md)).

## What went wrong

- A manager kept a rota warning with a reason, nine hours' rest before a Saturday set-up. Friday's bar shift then ran on to
  half past one. The warning now said seven hours and was still marked as kept, with the reason given for nine. The same held
  for a different shift, or a different absence, that broke the same rule.
- A right-to-work check dated after a shift let that shift be published.
- The layout reviews desk said "All caught up" when its queue could not be read.
- A hallkeeper's sheet read the event's issues once, when it was opened, and went on saying "No open issues" all day.
- Mission Control said "Live now" while every one of its reads was failing.
- The paper check went on saying "This is the current sheet" to somebody who came back to the page after a newer version had
  been issued.
- The Team page said that an invitation had not been recorded when only the answer had been cut short. A finished send also
  cleared the next colleague's address, half typed. A client who joined left the list with no word of why.

## What changes

- **A kept warning remembers what it was about and how far past the line it was** (`RotaWarningExtent`: each other shift,
  each absence, the day or the week, and the minutes of each). The reason covers those things at that size or smaller.
  Anything else, one more shift or absence included, opens the warning again and shows the reason it was kept for before.
- **A warning names everything it is about.** A shift that overlaps two others, or falls in two absences, says both. Work
  without a break is said on the last shift that runs on, for the whole of it, so a shift added to the end is a new warning.
  A page sends the warning as it read it, and is refused (`WARNING_CHANGED`) when it has grown since. A reason kept before
  this change has no size on record and covers its warning until the shift changes, as before.
- **A right-to-work check must have been made by the day of the shift.** A draft before that day is not published. Nobody is
  put on a published shift that comes before their check, and a published shift is not moved to before it. Nothing is said of
  a shift that is already published when a later check is recorded: the record keeps one date, so a follow-up check looks
  the same as a late one.
- **The reviews desk claims nothing about a queue it has not read.** When a later read fails, or has no answer, it says from
  when the queue is and offers to read it again. A first read that nothing answers is said to have failed, not to go on.
- **After a choice that no answer came to, the reviews desk reads the review again** and says where it stands. It no longer
  says that nothing was changed, or that nobody was emailed, unless the server refused.
- **A choice that did not go through reaches the person who made it wherever they are.** Somebody who has left the desk, or
  opened another review, reads a notice that names the layout. Without it a colleague's rejection, met by an approval, took
  the row off the list just as the approval would have.
- **An open sheet reads the event's issues again** every minute while it is in view, when it is looked at again and when the
  signal returns. If a read fails, it says since when they have not been read.
- **Mission Control says "Live now" only while its reads come back.** Otherwise it says the time it was last read, and keeps
  trying. A read with no answer for fifteen seconds is given up and asked again, with twice as long each time up to a minute.
- **The paper check asks again**, and prints when it last asked ([the note](../../engineering/paper-version-check.md)).
- **The Team page says an invitation may have been recorded whenever no refusal came**, clears only what was sent, and says
  that clients and planners are not listed once they have joined.

## Proof

- `rota-postgres.test.ts`, on a real database: a kept warning opens again when another shift grows and is covered again when
  it goes back; a warning that has grown since it was read is not kept; a check dated later stops a publish, a new name on a
  published shift and a move to an earlier day.
- `staff-rota-checks.test.ts`, `ShiftEditor.test.tsx`, `rota-format.test.ts`, `ReviewsView.test.tsx`,
  `useHallkeeperContext.test.tsx`, `KeepInView.test.tsx`, `EventMissionControl.test.tsx`, `SheetCheckPage.test.tsx`,
  `TeamView.test.tsx`: each state above, with reads that fail and reads that are never answered.

## Open

- The staff record keeps one right-to-work date, so the first check is lost when a follow-up is recorded over it. A draft for
  a day before the follow-up can then not be published. Keeping both dates needs a column.
- The Team page writes an invitation's last day in the reader's own time zone, the email in the venue's.
- The sheet reads again only the event's issues, tasks and handoff. Its schedule and rooms are as they were when it was opened.
