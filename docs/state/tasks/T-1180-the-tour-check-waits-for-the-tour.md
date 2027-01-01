# T-1180: the tour's graphics check waits until the tour has been drawn

- Status: in review, in the pull request that adds this file. One browser test and the release gate's tooling; nothing of the product. The test is the graphics check's own reviewed benchmark, so it owes that check.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 to mend the root causes of checks that fail with nothing wrong. The owner approved the re-pin by name on 1 January 2027.

## What was wrong

- On 31 December 2026 the card's check of another change was red once: "orbiting the dollhouse", *the first drag must build no program and upload no
  texture* (run [52975983015](https://github.com/codemaker66/omnitwin/actions/runs/52975983015), first attempt). The renderer held nothing before
  the drag and two programs and one texture after it: what every arrival builds (T-971's record). The case had looked before the first drawing.
  A fresh run on a quiet PC was green at the first go. It is the only failure of its kind in the 160 rounds that are still kept.
- Why it could: four of the five cases of `twin-performance.spec.ts` waited for Playwright's `networkidle`, the hop's twice. A page reaches that state once. The first half
  second without a request counts, every later wait for it is over at once, and on a busy machine that half second passes while the page still
  reads its own code. The loading sign goes at once in the dollhouse, whether the model is there or not.

## What changed

- They now wait until the tour has been drawn and has asked for nothing, waited for nothing and built nothing for half a second, counted from then
  on (`tourAtRest`). No limit, size, fixture, launch flag, case name or attachment changes.
- The file is the gate's reviewed benchmark, so the hash that the gate holds of it moves with it.

## Checked

Shown on GitHub's machines, on master 61aad4b66, in the order that a busy machine gives (runs [52980117544](https://github.com/codemaker66/omnitwin/actions/runs/52980117544), [52980458915](https://github.com/codemaker66/omnitwin/actions/runs/52980458915) and [52986081762](https://github.com/codemaker66/omnitwin/actions/runs/52986081762); software drawing, so what the renderer holds is compared there and not its speed):

| | As it was | Mended |
| --- | --- | --- |
| The dollhouse, a processor six times slower | looked before the first drawing 5 times in 5: 0 programs and 0 textures, then 2 and 1, the very numbers of the failure | 0 in 5 |
| The dollhouse, the tour's files 700 ms late | 5 in 5 | 0 in 5 |
| The dollhouse, nothing held back | 0 in 4 | 0 in 4 |
| The panorama, each of the three | 0 in 12: its loading sign stays until the panorama is there | 0 in 12 |
| A program really built at the first press | red 6 times in 6 | red 6 times in 6, and 3 times in 3 with late files as well |
| The hop's pictures | once in 4 counted one panorama too few: 13 and 282,795 bytes, 14 and 321,720 four seconds later | 14 and 321,720 in 4 of 4, inside the budgets of 18 and 360,000 |
| The arrival's pictures | 5 and 120,215 bytes in 4 of 4 | the same in 4 of 4 |

On a real card as well: an RTX 4090 in a Windows PC that other work kept full, drawn with Direct3D (there OpenGL gives no smooth-edged canvas of that size). Twelve drags were measured:

- The tour's files 700 ms late: as it was, the dollhouse again began at 0 programs and 0 textures and ended at 2 and 1. Mended it held 2 and 1 before and after, and the panorama 4 and 2.
- Nothing held back: the same before and after in both versions, in five of five.
- A program really built at the first press: seen in three of three.
- The speed limits and the count of warm-up frames say nothing there: on the full PC both versions missed them alike. The graphics check judges them, on a quiet one.

With it, on master 2e18c5c20846, types and lint of the web app, all 498 browser cases counted, the gate's own 560 tests and its 31 in Python with the new hash, and the scripts' own 204 pass (run [53160500744](https://github.com/codemaker66/omnitwin/actions/runs/53160500744)).
