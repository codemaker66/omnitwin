# T-1090: the preview page shows only what it has, and the daily live check counts the frames it missed

- Status: In progress.
- Impact: 2. Effort: one day. Dependencies: none. Web only: no database change, no route.
- Source: points of the December 2026 review, each read again on master before any change, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)). It goes on from [T-1048](T-1048-the-visual-lab-and-the-settings-files.md).

## What was wrong

**On the preview page of a room** (`/dev/trades-hall-visual`, for our own reviewers; preview and local builds only)

- It asked for the room's registered package before it knew who was signed in, so an administrator was refused too. It then said
  "No real asset loaded yet", the words for a room that has none.
- A room without a recorded outline was drawn as the Grand Hall, with the Grand Hall's planning cues and guest routes on it.
- "Mesh" and "Hybrid" lit up beside a capture and changed nothing.
- "Internal draft saved" stood in the top bar. The page saves nothing.
- From 1120 px down the evidence panel was not drawn at all, phase cards were cut off at their second line, and on a phone the
  overlay controls were gone too. What went wrong with a capture was said only where a computer shows it.
- Just above 1120 px the review label ran into the next cell of the top bar, and the line that says how far a capture has come
  lost its count.
- The guest simulation ran again for every phase, though it reads no phase.
- What one person had been shown, a drafted explanation among it, stayed for the next who signed in on the same page.

**In the daily look at the live site** (`e2e/production-live-route-pass.spec.ts`)

- A page that drew hardly any frame passed: only the frames that came were judged, never how many.
- It measured after the page had been used, not while. A page that froze under the wheel passed.
- When a page did not come in time, it said only that something was missing. A page met in the minute of a release could not be
  told from a broken one.
- The report named a window the page did not have: 1440 by 900 for two pages opened at 1280 by 900.

## What changed

**The preview page**

- Every read waits for the sign-in. A refused package and one that could not be read each have their own words, and neither is
  called "none".
- A room without an outline is not drawn, and the page says so. A capture is still shown for it.
- Beside a capture the two buttons say that they do nothing and why. A capture that cannot be drawn is taken down: the outline,
  its camera and its buttons come back, and the page says what failed.
- At 1120 px and below the page scrolls. The evidence panel and the overlay controls are there, a phase card is seen whole, and
  one line under the top bar says which room this is and what is on the canvas.
- The review label takes two lines on a narrower computer screen, and the line on the capture has room for two.
- One simulation is made and used for every phase that has no stored one.
- Each person who signs in gets the page anew.
- Style rules for elements that are no longer there are gone, here and in two neighbouring style sheets, and two functions that
  only tests called.

**The daily look**

- It counts. Fewer than half the frames that sixty a second would give is a fault, and so is a sample in which the page was
  given no input.
- It records while the page is being used and for 1.2 seconds after. No single frame may then take more than 200 ms. The older
  limits stand as they were.
- A page that did not come is told about, in the log and in the evidence that is kept: which files did not come, what stood
  there, how often the page was loaded, and whether it came by itself within 20 seconds (`e2e/support/failed-page.ts`).
- The window in the report is read from the page.
- The counting is in `src/test/frame-sample.ts`, where unit cases hold it.

## Held by

- `TradesHallVisualPage.test.tsx`, `TradesHallVisualPage.draft.test.tsx`, `frame-sample.test.ts`.
- `e2e/trades-hall-visual.spec.ts`: the case on layer and phase controls goes on at 1121 px, where each cell of the top bar
  holds its own words, and at phone size.

## Going back

A plain revert, at any time. Nothing is stored. The daily look is then as lenient as before.

## Left

- A package that is refused because the reviewer is not an administrator cannot be asked for from this page.
- Nobody has looked at the page on a real phone.
