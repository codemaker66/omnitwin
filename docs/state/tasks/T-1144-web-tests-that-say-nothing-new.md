# T-1144: tests of the web app that cannot fail or say what others say

- Status: In review, one request after the other. The first one, the tests of the helpers and of the pages, is live (#884, live since 30 December 2026). This is the second: its section stands at the
  end. Thirteen more test files follow with a change to the 3D code, because their path asks for the check on a real graphics card.
- Impact: 1. Effort: medium. Dependencies: none. What the site and the API do stays the same: no line of the product changes; no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's yes of 28 December. Of its findings on the web app's tests, 183 belong to
  this step. The planner's own tests are the second request.

## What went: 1,677 lines net in 91 files

| What | Lines | Where |
| --- | --- | --- |
| Cases and single checks that another check holds | 440 and 802 | the helpers' tests; the pages' tests |
| Cases that cannot fail, or only repeat the compiler | 102 and 85 | the same |
| Words looked for in the source of a page: held by a drawn or run test, by the compiler, or by another test of the same kind | 116 | the pages' tests |
| Headings that repeat the name under them, second imports, detours | 29 and 129 | the same as above |

The helpers' tests lose 571 lines and gain 9, in 42 files; the pages' lose 1,132 and gain 17, in 49. The runner counts 917 cases before and 854 after
in the first, 1,256 and 1,155 in the second. Each reason is a commit of its own, three for the helpers and four for the pages.

## What stays

Of the 183 findings, 71 went as the reading asked, 38 went in part, 52 stay, and 10 wait because an honest mend needs new lines or a shared piece. The other
11 belong whole to the nine files that follow, and one stands half here and half there.

- House rules: every pin and every line of the patched splat add-on that a test holds, what each role may open, the headers of the leaflet's frame, chair stock,
  room figures and limits. Where one of two checks of such a thing went, the other asks for the same value of the same thing.
- Sizes, colours and print rules that are held only as text.
- What only one case has: a value of zero, an empty list, an order of steps, a point on the other side of nought, the story of a fault.
- On the list and kept: the tape measured from one side of nought to the other and the numbers of a room's ready-made viewpoints, after a second reading, and
  the only case that noticed when the see-through walls were half solid, after a trial.

## What waits

- A drawn test for the hint that shows while a piece is placed. Today the drawn tests only look that it is not there.
- Nine test files beside the 3D code: 194 lines out and 8 in. Nothing that went here needs them to land, and nothing in them needs this.
- Nine smaller places where an honest mend needs a new line or a shared piece, such as a gangway test whose check stands behind a condition, so that it passes when
  nothing is set.

## How it was shown that nothing is lost

- For each of the 356 checks that went, the check that stays was written beside it with its line and its value. A check that only repeats the compiler says so.
- By hand: 105 times one place in the product was broken, the tests were run and the old text was put back.
- By machine: in 65 test files the old and the shortened file ran side by side against 2,851 small breaks, one at a time (a number, a sign, a word, a step
  left out), in the functions that the removed lines name. 1,561 were noticed before and 1,544 after; the 17 others change a word that the compiler refuses.
  The remaining 1,290 neither file noticed. For tests that draw a whole page only a part of the breaks was run, and breaks that hung both files are not counted.
  The other files were changed only in comments, read a style sheet, a page's source or the splat add-on, or have cases that this way of running cannot judge;
  they were read by hand, and tried by hand where more than thirty lines go.

## Seen on the way, not changed here

- The scale between metres and drawn units is 1, so the tests of the measured distance would not notice if one direction forgot it.
- The tests of the speed figures' store do not notice if the figures are open from the start.
- The case on the direction of the rooms' outlines never looked at the direction.

## Checked

THE CHECKS ARE STILL TO COME

## The second request: the tests of the planner, its stores, the guest lists and the tour

- The same source and the same yes; 93 more findings of the reading, on 61 files. No line of the product changes; no migration, no setting.
- 860 lines fewer in 44 files: 891 out, 31 in. Three files go as a whole. The runner counts 1,529 cases before and 1,459 after in these files.

| What | Lines out | Where |
| --- | --- | --- |
| Cases and single checks that another case holds | 479 | guest lists, the log of changes, undo, the lenses, the room's stores |
| Three files that fuller files repeat | 167 | the camera's viewpoints, the lens buttons, the size of the room |
| Headings that repeat the name under them, a detour here and there | 151 | the stores, the toolbox |
| Cases that cannot fail, such as one that reads what the test has just written | 94 | guide lines, viewpoints, the section slider, the log of changes, event details, a typed time |

Four more files of the same list (62 lines out, 2 in; 58 cases before, 54 after) ask for the check on a real graphics card: floors, contact shade, ink lines, overlays. They
travel with a later request of the 3D parts. The counts below include them.

**What stays.** Of the 93 findings, 62 went as the reading asked, 3 in part, 23 stay, and 5 need new lines or a rewrite and not a deletion. One of those that stay
waits for the owner. On the list and kept: how long a guest list is held and its limits, number by number; that no refusal says a guest's name; what the page shows after
somebody else has deleted the list; the only case that a stand-in for the server refuses what the server refuses; the wait of 600 ms before a save; the example rates for
furniture, sound and pictures. Two more stay after a trial: a reset that keeps the open layout of the log, and the example rate for lighting, are each noticed by one case only.

**How it was shown that nothing is lost.** For each of the 148 checks that went, the check that stays was written beside it with its line and its value, or why it cannot fail.
By hand, 53 times something in the product was broken, the tests were run and the text was put back. By machine, in 37 test files the old and the shortened file ran side by
side against 571 small breaks, one at a time: 250 were noticed before and 249 after. The one between them, another name for a room, is noticed by the test of the rooms' floors.
The other files changed only in comments or set-up, or were tried or read by hand.

**Seen on the way, not changed here**

- The length of a window on the When ribbon is rounded to whole minutes, and its test file does not ask for it: with the rounding taken out nothing in it turned red, before or after.
- That a late answer moves nothing once another layout is open is noticed by one case only of the log's own tests.
- The first value of the store that holds the room's size has no test of its own; the case that seemed to ask read what the test itself had put there.

- STILL TO COME (the hosted checks of the second part)

To see what a file held: `git log -p -- <path>`. Going back: a plain revert, which was tried.
