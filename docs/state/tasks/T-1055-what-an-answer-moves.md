# T-1055, third part: what an answer moves, it moves in the same drawing

- Status: in review, in the pull request that adds this file. The first two parts are
  [the tests that fail with nothing wrong](T-1055-tests-that-fail-with-nothing-wrong.md) and
  [the page tests that look too early](T-1055-page-tests-that-look-too-early.md).
- Impact: 3. Effort: half a day. Dependencies: none. Small changes to six pages; no migration.
- Source: the seventeen page cases, in eleven files, that the second part found red on a pretended busy machine and green
  without the pretence.

## What was wrong

After a press React draws and runs the page's effects at once. After an answer from the server it draws, and runs them a moment
later. On a busy machine, or a slow phone, that moment is long enough for a key, a press or another answer to fall into it.

1. **Eleven of the seventeen were the pages' own**, in six places:
   - The client's event: for one drawing the event still stood beside the sentence that it is no longer linked to her account.
   - The client's proposal: a second "Try again", pressed as soon as it was drawn, left the sentence after it without the
     keyboard and without a screen reader's voice.
   - Many portraits matched at once, the suppliers on the Day Board and the planner's view-only links: the control that had the
     keyboard went, and the one that takes it over got it a moment later. A key pressed between the two fell on the page.
   - The suppliers again: when a colleague removed a supplier, the open change form went one drawing before the line that says
     the change was not saved.
   - The planner's timeline: a freeze answered in the moment the stage had come to another phase took the stage back to the
     phase before. The timeline asked its own bar where the stage stood, and the bar is drawn a moment after the stage.
2. **Six looked too early**, and the page was right: the review desk pressed "Approve…" while it was still held for a read; the
   booking ribbon pressed Set before the read it was meant to wait for had begun; the enquiry desk read a sentence before the
   room's name had come; the Diary counted the tray's read when only the board's had set out. On the review desk one red case
   also took its neighbour with it, because the answers it had left unused were given to the next.

## What changes

1. `ClientRequests.tsx`, `ProposalPage.tsx`, `BulkPhotoMatch.tsx`, `DayBoardSuppliers.tsx` and `VisitorPlanLinkActions.tsx`: what
   an answer moves is moved before the screen is painted. What a press moves stays as it was: React does that at once.
2. `RoomLayoutTimelineDock.tsx`: a freeze that is read back asks the stage itself which phase it shows.
3. `src/test/each-drawing.ts`: a test can look at the page each time it changes, at the moment a browser could paint it. The
   cases for the first five pages look there, so they fail without the mend on any machine and not only on a busy one.
4. The four tests that looked too early wait for what they ask about. The review desk's cases start with no answers left over.

## Not changed

Three more effects have the same shape and no case that shows a person losing anything: the opening controls of the venue's
set-up, the staff proposal panel, and the note about where the focus returns on the client's proposal.
