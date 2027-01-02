# T-1182: the event-day case takes the field's place while nothing glides

- Status: in review, in the pull request that adds this file. One browser case and this record; nothing of the product.
- Impact: 3. Effort: an hour. Dependencies: T-1179, which brought the part of the case that this mends.
- Source: hours after T-1179 had landed, the case needed three goes in a joint trial of another change on 1 January 2027.

## What was wrong

"event-day controls acknowledge changes, update tasks, and log issues" (`button-action-audit.spec.ts`) checks on a phone that the field somebody types in stays where it stands while their last report comes
back refused and a notice comes in at the top of the board. It was red now and then, on some machines nearly every time, with the field mostly 11 or 32 px from where it had stood.

The page is right, and nobody who uses it meets this. The case took the field's place too early. It types into the title while that is off the screen, and the app's pages glide to what is typed in
(`scroll-behavior: smooth` in `index.html`). The case then scrolled the title to the middle at once and read its place. The browser draws a glide apart from the page's own script, so the step that was on its
way still came, after the reading. The glide begins with 3, 11 and 32 px from one picture to the next: the numbers that were seen.

A diary kept in the browser while the case played showed it: every picture, every scroll and every block above the field. Four red rounds were written down to the end. In three of them the field moved before
the answer was drawn, and held its place to the pixel when the notice came in. In the fourth, on a machine that had drawn nothing for a second, a longer step of 210 px came in the same picture as the notice.
Two different mends of the page did not help, and the page from before T-1179 was red under the same steps too, in one round of eight.

## What changed

- Motion is reduced while the case gets itself into place, so that nothing glides and the place it takes is the place where the field stands. The motion is back before the answer comes: that part plays as
  most people have it. It is given back by name (`no-preference`, what a case has that says nothing): Playwright's `null` would leave it to the computer's own setting.
- No line of the check is weaker, and the bound is the same, less than 2 px.

## Checked

- **The case as mended**, in CI's browser on a hosted machine: green in 60 goes of 60 at full speed, and in 33 of 33 at a half, a quarter and a sixth of the processor's speed. 0.4 s after its end the field
  still stood where it had stood, and the page's motion was on. The old case beside it on the same machine was red in 6 goes of 20 at full speed, by 32 and once by 210 px, and in 3 of 8 at half speed, by 59 px
  ([53224753436](https://github.com/codemaker66/omnitwin/actions/runs/53224753436)). In an earlier run it was red in 11 goes of 12, by 11 px each time ([53215127034](https://github.com/codemaker66/omnitwin/actions/runs/53215127034)).
- **It still fails for what it is there for.** Three mistakes planted in the page, one at a time, each turned the last line red in ten goes of ten at full speed and in six of six at a quarter of it. Each has its
  own number, the same in all sixteen: the form's empty line out of the page's flow 100 px, the words of the answer pulling the page to themselves 209 px, the notice coming in while the browser holds nothing
  100 px ([53224774117](https://github.com/codemaker66/omnitwin/actions/runs/53224774117)).
- **A diary of every picture and every scroll**, kept in the browser while the old case played: on the page as it is ([53215127034](https://github.com/codemaker66/omnitwin/actions/runs/53215127034)), with two mends of the page that
  were tried and dropped, and on the page from before T-1179 ([53215143548](https://github.com/codemaker66/omnitwin/actions/runs/53215143548)).
- **The web package** with this change, on master 69eaef4ee1be: types, lint, 498 browser cases there and counted, and `.github/gpu`'s own 560 tests, on a hosted machine in place of `scripts/check.sh` on a PC
  ([53225221618](https://github.com/codemaker66/omnitwin/actions/runs/53225221618)).

## Left

- Six other places in the browser tests scroll at once, and none has this fault. Three read in the same breath (`day-board.spec.ts` 740 and 746, `public-config-flow.spec.ts` 283). Two play with motion reduced
  and only ask whether something is in view (`operational-state-visual-performance.spec.ts` 1373 and 1534). The sixth, `day-board.spec.ts` 816, reads the page's place a step later with the motion on: a listener
  that asks the page after every reading whether it goes on scrolling heard nothing there ([53225963499](https://github.com/codemaker66/omnitwin/actions/runs/53225963499)).
- Cases that read a place after a press has scrolled the page, without a scroll of their own, were not looked through in this change.
