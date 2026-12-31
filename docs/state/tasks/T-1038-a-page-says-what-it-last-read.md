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
  Anything else, one more overlapping shift or absence included, opens the warning again. The reason it was kept for before
  is shown where the warning still stands on the same shift and that shift has not itself changed; a warning that moves to
  another shift is new there and shows none. For work without a break it is the length that counts, not which shifts make
  it up: one swapped for another of the same hours leaves the reason standing.
- **A warning names what it is about**: each shift or absence, or above three the first two and how many more. Work
  without a break is said for the whole of it, on the last shift that made it longer, so a shift added to the end is a new
  warning. That holds for a shift that overlaps one before it too, which [T-983](T-983-the-rota-and-the-team-page-say-what-is-so.md)
  said only as a double booking: twelve hours without a break could stand behind a reason given for seven. A page sends the
  warning as it read it, and is refused (`WARNING_CHANGED`) when it has grown since. A reason kept before this change has no
  size on record and covers its warning until the shift changes, as before.
- **A right-to-work check must have been made by the day of the shift.** A draft before that day is not published. Nobody is
  put on a published shift still to come that is before their check, and such a shift is not moved to before it, unless the
  check on record already came after it: the record keeps one date, so a follow-up check looks the same as a late one. For
  the same reason nothing is said of a shift that is already published when a later check is recorded. A shift that has
  begun, or is set to a time already past, can still be put right: there any check on record is enough, whatever its date.
- **The reviews desk claims nothing about a queue it has not read.** When a later read fails, or has no answer, it says from
  when the queue is and offers to read it again, and goes on saying so when that read fails as well. A first read that
  nothing answers is said to have failed, not to go on.
- **After a choice that no answer came to, the reviews desk reads the review again** and says where it stands. It no longer
  says that nothing was changed, or that nobody was emailed, unless the server refused. The note typed, and the tick for who
  is emailed, stay in the form until the review is seen to have moved, also when nothing can be read. Once it has moved, that
  choice is accounted for: a later one that is refused is said to be refused, not unanswered. When a later read of the queue
  shows the move, "has not moved" and the form go, and the desk says where the review stands and that it cannot tell whose
  choice that was. A second press that meets another being recorded is not called somebody else's: it may be the first.
- **A choice that did not go through reaches the person who made it wherever they are.** Somebody who has left the desk,
  or opened another review, reads a notice that names the layout and stays until it is closed. Without it a colleague's
  rejection, met by an approval, took the row off the list just as the approval would have.
- **An open sheet reads the event's issues again** every minute while it is in view, when it is looked at again and when the
  signal returns. If a read fails, it says since when they have not been read.
- **Mission Control says "Live now" only while its reads come back.** Otherwise it says the time it was last read, and keeps
  trying. A read with no answer for fifteen seconds is given up and asked again, with twice as long each time up to a minute.
- **The paper check asks again**, and prints when it was last answered ([the note](../../engineering/paper-version-check.md)).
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
- A failure told after its page was left stays until it is closed on the reviews, pipeline, pricing and rota desks, but not
  everywhere. Among others, a reply to an enquiry that could not be recorded, a space that was refused when it was made,
  changed or brought back, and a file that did not upload are still told for four seconds.
- The sheet reads again only the event's issues, tasks and handoff. Its schedule and rooms are as they were when it was opened.
