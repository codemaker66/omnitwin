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
- The browser cases for its place, three sizes with motion and three without, pass; four of them had been written to fail for exactly this.
- With the mends before it: every page test and all eight browser parts (the runs of that request); lint, types and the count of the cases (run [52755395903](https://github.com/codemaker66/omnitwin/actions/runs/52755395903)).
- On everything that was to go live before them, as it stood on 30 December, and with the tour's hint on it: every page test, 25,362 passed; every browser case that runs without the graphics card, 438 passed at the first try and 54 that are left out on purpose; the finished build and its page-load case; the Day Board's case and the tour card's case ten times each, and red for each of nine planted mistakes; lint, types and all 498 browser cases counted (runs [52861530581](https://github.com/codemaker66/omnitwin/actions/runs/52861530581), [52861626103](https://github.com/codemaker66/omnitwin/actions/runs/52861626103), [52862017244](https://github.com/codemaker66/omnitwin/actions/runs/52862017244), [52865000554](https://github.com/codemaker66/omnitwin/actions/runs/52865000554), [52865031545](https://github.com/codemaker66/omnitwin/actions/runs/52865031545), [52865059318](https://github.com/codemaker66/omnitwin/actions/runs/52865059318), [52865084749](https://github.com/codemaker66/omnitwin/actions/runs/52865084749), [52865931935](https://github.com/codemaker66/omnitwin/actions/runs/52865931935), [52866052011](https://github.com/codemaker66/omnitwin/actions/runs/52866052011) and the seven after it).
- The server's own suites with their databases, on the whole day as it is laid on 31 December: 10,712 cases passed and none failed, each of the 107 required database suites in full, and the database gates (runs [52907730472](https://github.com/codemaker66/omnitwin/actions/runs/52907730472), [52907976269](https://github.com/codemaker66/omnitwin/actions/runs/52907976269), [52908004288](https://github.com/codemaker66/omnitwin/actions/runs/52908004288) and [52908445276](https://github.com/codemaker66/omnitwin/actions/runs/52908445276)). On the same state too, each step as CI's workflow words it: lint, the types of every package, the full build with its bundle checks, the server's image, the shared packages and the tools (runs [52910588012](https://github.com/codemaker66/omnitwin/actions/runs/52910588012), [52910651445](https://github.com/codemaker66/omnitwin/actions/runs/52910651445), [52910116557](https://github.com/codemaker66/omnitwin/actions/runs/52910116557) and [52910525103](https://github.com/codemaker66/omnitwin/actions/runs/52910525103)).
- On 1bbe539e0cb5, everything that goes live before them as it stands on the morning of 31 December (with #897, #891, #896 and T-1173, on paper): laid without a clash, the very lines that were tested, and the three test cases that came after them. Lint, types, the scripts' own tests, the four page test files that came or changed last and all 498 browser cases counted, on the same state without T-1173 (run [52914836398](https://github.com/codemaker66/omnitwin/actions/runs/52914836398)). The setup sheet with T-1173 and these together: tried when T-1173 is on master.

## Left

- On a screen of 320 by 568 pixels the hint lies over a corner of the room's card until the first tap. It was cut off at both edges there before.
