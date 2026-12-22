# T-823: the press that sets a dining table down no longer answers the seats question it opens

- Status: done. [#562](https://github.com/codemaker66/omnitwin/pull/562) merged on 10 December 2026 (master 007d97e10) and is live on production, where a read-only check at phone size passed the same day (below).
- Impact: 3. Effort: 1 day. Dependencies: T-817.
- Source: found in the T-817 pass's first real-browser runs, 8 December 2026. On a phone 393 pixels wide, a tap on the floor where the question's main answer then stood placed a table and ten chairs without the question being seen.

## What changes

Setting a dining table down opens the seats question. On a touch screen it opens as the finger lifts, and the browser then sends that same tap's mouse events and click to whatever is under the finger, which by then is the question. So the tap that placed a round table could land on "Place with 10 seats", "Table only", Cancel or the backdrop, and answer the question before it had been seen. With a mouse, the second click of a double click did the same.

The question now answers only to a press that began on it, and its first press is dropped when the browser counts it as the second of a double press. A key on a focused button, and assistive technology, answer as before.

## Checked

- Tests seen failing first: fourteen new cases in `ChairCountDialog.test.tsx`. Six of the nine for the left-over events fail on the old component, and four of the five for the double press fail on the first commit's.
- The small-phone browser case now sets a table down on the floor exactly where one of the question's answers will stand, and checks that the question is still there.
- In a real browser on the production build, before and after, on a phone (393 by 852 and 320 by 568, touch) and with a mouse (1366 by 641). The pull request's description has the table.
- Live on production, 10 December 2026, about 15:10 UTC: a read-only check on a phone profile (393 by 852, touch) in headless Chrome. The draft the planner makes on opening, and that draft's own save, were answered inside the browser. Any other write would have been refused there, and none was attempted.
  - A touch on the floor opened the seats question, and its main answer, "Place with 10 seats", was located on screen.
  - On a fresh page the table was set down by a touch exactly where that answer then stands. The question opened and was still open 2 seconds later, and 7 seconds after the touch the planner had saved no piece.
  - A deliberate tap on "Table only" then placed one table, and the save the planner prepared held exactly one piece.
  - The page logged no error.
- The same script as a control, the same day. Against a build of master from before the change (63ad882b4) it fails: the one touch sets the table down and seats it, the question is never seen, and the planner saves eleven pieces. Against the change's own build (31d292a41) it passes.
- An earlier live run that day, about 12:15 UTC, passed too but is not counted. One of its steps looked for an unseen save 2 seconds after the touch, and the planner saves after 3, so no build could have failed it. The check's stand-in also answered the save in a shape the planner refuses. Both were corrected before the control and the run above.

## Open

- Nothing for this task. What the change leaves as it was is listed in the pull request's description, under "What stays".
