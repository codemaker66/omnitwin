# T-964: the Diary board's drawer-save case answers every read the board starts and waits for the board

- Status: in review. Test-only pull request.
- Impact: 1. Effort: under a day. Dependencies: none.
- Source: the case "holds a booking saved from the drawer until the board has read it again, so reopened at once it
  says what was saved" in `DiaryBoardPage.test.tsx` failed in two CI runs of pull requests that change no Diary file
  (20 and 21 December), both times at line 630, column 115 of the file as on the default branch: its last wait, for
  the board to show what it read (`expected null not to be null`). On its own it passed 30 of 30 on hosted runners.

## Cause

- The case holds the board's reads after each save slow, and at its end answered them with one loop over the reads it
  had collected so far. A read the board starts after that loop reached the case too late and was never answered, so
  the board never showed what it read and the last wait ran out. The board starts a read after a save from an effect,
  and a loaded machine can put that effect after the case has moved on.
- That is the only cause seen: both failures were at the last wait. The case's first check also read the board
  straight after the "Saved" notice without waiting. No failure was ever there, and the page sets the notice and the
  booking as saved in one update, so it is not a cause. The case now waits there too, as the case beside it already
  does, as tolerance only; the run on a board made 40 ms late shows that tolerance, not a fault of the page.
- Both are in the case's own wording. The page is unchanged.

## What has changed

- `DiaryBoardPage.test.tsx`, this case only. The board's reads are held slow as before, and the case now answers every
  one: the reads held when it answers, and any the board starts after. It waits for the booking as saved, and for the
  board to show what it read, with `findByRole`.
- The steps are in one function that takes how long after the board starts a read the case first learns of it. Two
  cases run it: the board starting its reads at once, which is the existing case under its existing name, and the board
  starting them 50 ms late.
- What the case proves is unchanged: the booking as saved shows before the read is in, a change to it names the saved
  title as seen, and once a read set out after the saves is in, the board shows what it read.
- No page, helper or other case changes.

## Checked

- The pull request's description lists the runs, with their figures: the case before the change failing under a late read and under a board
  a tick behind its notice, the changed case passing both, three planted faults in the page each failing it, the file
  run thirty times on its own and thirty times beside two other vitest processes on hosted runners, the web suite's
  second half, and the web package's typecheck and lint.
