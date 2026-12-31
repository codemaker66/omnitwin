# T-1172: the tour's first hint stands clear

- Status: in review, in the pull request that adds this file. Web only. It touches the walkable tour, so it owes the check on the graphics card.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find what is broken and to mend what is certain; the owner agreed to it on 30 December 2026.

## What was wrong

Whoever opens the public tour for the first time gets one hint for eight seconds or until the first tap: "Click to move · drag to look · WASD
to walk". On an upright phone it lay across the lower half of "See the plan". For whoever asks for less motion it stood half off the screen:
the slide that brings it in was also what put it in the middle, and they have no slide. It spoke of keys that a phone doesn't have.

Four browser cases had been written to fail for exactly this, and the register counted them as expected to fail.

## What changed

- The hint stands above "See the plan" and Rooms, is never wider than the screen, and stands in the same place with less motion as with more
  (`twin.css`, `quick-actions.css`).
- On a touch screen it says "Tap to move · drag to look" (`twin-copy.ts`).
- The four cases are ordinary ones now, and the register expects nothing to fail any more.

## Held by

`e2e/twin-tour-responsive.spec.ts`: at each size, with motion and with less, the hint is whole and lies over neither button.

## Checked

- Looked at over the real hall at 390, 360, 320, 820, 844 (across) and 1366 pixels, with motion and with less: the hint is whole and lies over neither button at any size.
- On the live tour as it was, on 31 December, on an upright phone of 390 by 844 pixels: the hint lay over the row of buttons by 217 by 13 pixels and spoke of clicking and of keys (run [52992268232](https://github.com/codemaker66/omnitwin/actions/runs/52992268232)). The same look follows the release.
- On everything that was to go live before it, as it stood on 30 December: every page test, 25,362 passed; every browser case that runs without the graphics card, 438 passed at the first try and 54 that are left out on purpose; the finished build and its page-load case; lint, types and all 498 browser cases counted (runs [52861530581](https://github.com/codemaker66/omnitwin/actions/runs/52861530581), [52862017244](https://github.com/codemaker66/omnitwin/actions/runs/52862017244), [52865000554](https://github.com/codemaker66/omnitwin/actions/runs/52865000554), [52865031545](https://github.com/codemaker66/omnitwin/actions/runs/52865031545), [52865059318](https://github.com/codemaker66/omnitwin/actions/runs/52865059318), [52865084749](https://github.com/codemaker66/omnitwin/actions/runs/52865084749), [52866052011](https://github.com/codemaker66/omnitwin/actions/runs/52866052011) and the seven after it).
- On d23538de06ce, the master of its day, which holds the six small mends: laid without a clash, the very lines that were tested. On that master with [pull request 909](https://github.com/codemaker66/omnitwin/pull/909) in it as well, which lands beside this one and shares no file with it: lint and types of the web app and the server, the release gate's own tests and the scripts' own, and all 498 browser cases counted (run [53006389514](https://github.com/codemaker66/omnitwin/actions/runs/53006389514)); the tour's browser cases for its sizes three times each, 3,618 page tests of the tour and of the styles, and each of four planted mistakes noticed: centred by its slide alone, low on a phone as before, over the Rooms button alone, and the words for a mouse on a phone (run [53006424306](https://github.com/codemaker66/omnitwin/actions/runs/53006424306)).

## Left

- On a screen of 320 by 568 pixels the hint lies over a corner of the room's card until the first tap. It was cut off at both edges there before.
