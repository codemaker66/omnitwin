# T-1144: tests of the web app that cannot fail or say what others say

- Status: In review, one request after the other. The first one, the tests of the helpers and of the pages, is live (#880, live since 30 December 2026, 16:11 UTC). This is the second: its section stands at the
  end. Fifteen more test files follow with a change to the 3D code, because the project's rule asks for the check on a real graphics
  card there: it goes by a file's folder and by whether it imports three.js.
- Impact: 1. Effort: medium. Dependencies: none. What the site and the API do stays the same: no line of the product changes; no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's yes of 28 December. Of its findings on the web app's tests, 183 belong to
  this step. The planner's own tests are the second request.

## What went: 1,647 lines net in 92 files

| What | Lines | Where |
| --- | --- | --- |
| Cases and single checks that another check holds | 440 and 802 | the helpers' tests; the pages' tests |
| Cases that cannot fail, or only repeat the compiler | 102 and 85 | the same |
| Words looked for in the source of a page: held by a drawn or run test, by the compiler, or by another test of the same kind | 116 | the pages' tests |
| Headings that repeat the name under them, second imports, detours | 29 and 129 | the same as above |

The helpers' tests lose 571 lines and gain 9, in 42 files; the pages' lose 1,132 and gain 17, in 49. The runner counts 917 cases before and 854 after
in the first, 1,256 and 1,157 in the second. Each reason is a commit of its own, three for the helpers and four for the pages. Two commits bring checks:

- The photographs of the About page were asked for only as a number of pictures. A case names each of them now (`fresh.test.tsx`). Since T-1080 the four rooms'
  photographs there have no address until somebody goes down the page, so the case goes down it first and asks for the rooms' own by name: without that it would
  have looked at none of them and stayed green.
- A fresh reader broke what stays and found two rules that only words in a page's source had held. Both words are asked again, as they were: that the plan's
  picture shows the scene on the screen (`save-send-panel.test.ts`), and that a phone's room builds no dome (`room-mesh.test.ts`). The dome starts hidden, so the
  test that draws the room does not see it. Four notes that no longer fitted are put right.

## What stays

Of the 183 findings, 71 went as the reading asked, 38 went in part, 52 stay, and 10 wait because an honest mend needs new lines or a shared piece. The other
11 belong whole to nine of the files that follow, and one stands half here and half there.

- House rules: every pin and every line of the patched splat add-on that a test holds, what each role may open, the headers of the leaflet's frame, chair stock,
  room figures and limits. Where one of two checks of such a thing went, the other asks for the same value of the same thing.
- Sizes, colours and print rules that are held only as text.
- What only one case has: a value of zero, an empty list, an order of steps, a point on the other side of nought, the story of a fault.
- On the list and kept: the tape measured from one side of nought to the other and the numbers of a room's ready-made viewpoints, after a second reading, and
  the only case that noticed when the see-through walls were half solid, after a trial.

## What waits

- A drawn test for the hint that shows while a piece is placed. Today the drawn tests only look that it is not there.
- Eleven test files beside the 3D code, with two of the files of this request: 211 lines out and 11 in. Two of the eleven ask by running the page what the two words
  above ask of its source, and then the words go again. Nothing that went here needs them to land.
- Nine smaller places where an honest mend needs a new line or a shared piece, such as a gangway test whose check stands behind a condition, so that it passes when
  nothing is set.

## How it was shown that nothing is lost

- Each of the 353 checks that went has its line in a table: 323 name the check that stays, with its line and its value, 17 say that the compiler asks it already, and 13
  say why nothing is lost without one.
- By hand: 105 times one place in the product was broken, the tests were run and the old text was put back.
- By machine: in 65 test files the old and the shortened file ran side by side against 2,851 small breaks, one at a time (a number, a sign, a word, a step
  left out), in the functions that the removed lines name. 1,561 were noticed before and 1,544 after; the 17 others change a word that the compiler refuses.
  The remaining 1,290 neither file noticed. For 17 of the 65 files, most of them tests that draw a page, only a part of the breaks was run, in eight of them no more than
  twelve; breaks that hung both files are not counted.
  The other files were changed only in comments, read a style sheet, a page's source or the splat add-on, or have cases that this way of running cannot judge;
  they were read by hand, and tried by hand where more than thirty lines go.

## Seen on the way, not changed here

- The scale between metres and drawn units is 1, so the tests of the measured distance would not notice if one direction forgot it.
- The tests of the speed figures' store do not notice if the figures are open from the start.
- No test of the web app asks in which direction the rooms' outlines run. The case named after it accepted both, and went here.

## Checked

- On GitHub's machines, all the finished steps of the clear-up on one tree, the first eight commits of this one among them: the lint of the whole repository, the
  types of the web app, the web tests that the changes touch (777 files, 17,336 cases pass, 22 skip themselves there) and the browser cases (434 pass, 54 skip
  themselves there) are green.
- The ninth commit changes five test files and nothing else. They were run by themselves: 51 cases, all pass. Each of its two checks turns red when its rule is broken.
- Master was taken in once, because T-1080 changes the About page's test file too. The three test files that this step and the newer master both change were run on
  the joined code: 109 cases, all pass. The case on the photographs turns red when a room's photograph or one of its sizes is not there, when the rooms'
  photographs come without their sizes, and when the case does not go down the page.
- Everything runs again in the pull request's own CI.

## The second request: the tests of the planner, its stores and the guest lists

- The same source and the same yes; 93 more findings of the reading, on 61 files. No line of the product changes; no migration, no setting.
- 777 lines fewer in 49 files: 845 out and 68 in, counted commit by commit. Two files go as a whole. The runner counts 1,641 cases before and 1,580 after in these files.

| What | Lines out | Where |
| --- | --- | --- |
| Cases and single checks that another case holds | 465 | guest lists, the log of changes, undo, the lenses, the room's stores |
| Two files that other tests hold | 135 | the camera's viewpoints, the size of the room |
| Headings that repeat the name under them, a detour here and there | 151 | the stores, the toolbox |
| Cases that cannot fail, such as one that reads what the test has just written, and checks that the line beside them answers already | 94 | guide lines, viewpoints, the section slider, the log of changes, event details, a typed time |

Four more files of the same list (62 lines out, 2 in; 58 cases before, 54 after) ask for the check on a real graphics card: floors, contact shade, ink lines, overlays. They
travel with a later request of the 3D parts. The counts below include them.

**What stays.** Of the 93 findings, 59 went as the reading asked, 4 in part, 25 stay, and 5 need new lines or a rewrite and not a deletion. One of those that stay
waits for the owner. On the list and kept: how long a guest list is held and its limits, number by number; that no refusal says a guest's name; what the page shows after
somebody else has deleted the list; the only case that a stand-in for the server refuses what the server refuses; the wait of 600 ms before a save; the example rates for
furniture, sound and pictures. Five stay after a trial, each noticed by one case only: a reset that keeps the open layout of the log, the example rate for lighting,
the shape and the seats of a table that is not the first, a guest whose table is gone in the list by table, and the lens the planner opens on.

**How it was shown that nothing is lost.** For each of the 140 checks that went, the check that stays was written beside it with its line and its value, or why it cannot fail.
By hand, 53 times something in the product was broken, the tests were run and the text was put back. By machine, in 36 test files the old and the shortened file ran side by
side against 559 small breaks, one at a time. The old files noticed 250. The shortened ones notice 232 of these, another test file that stays 17 more, and the last one, another
name for a room, the test of the rooms' floors. The other 309 were noticed by neither. The other files changed only in comments or set-up, or were tried or read by hand.
Somebody who had not made the change then broke the product at 174 more places, one at a time: the last three of the five cases above are back because of that.

**One case came in for the first request.** After it a machine broke the web app's code place by place and asked which of the cases that had gone was the only one to notice (56,324 breaks;
a place that two groups of tests pass counts twice). One place
was left with less than before: the speed panel lets go of its key once it is gone. The case that still notices it does so only by the number of cases that stand before it in
`PerfOverlay.test.tsx`. One new case asks it by itself.

**Two rules of saving that no test had asked** showed up on the same way. A flush answers no when another layout was opened while its own save was out, so that nobody is told the venue holds the latest plan;
and a layout without a revision says what is missing and sends nothing. The machine had named a case that went for both. Tried by hand, with each fault really in the code, that case
did not turn red before either. Each rule has a case now: six faults, planted one at a time, each turned one of the two red.

**A fourth case, for the settings the planner opens with.** The store of the planner's cockpit writes them in two places, at its start and in its reset. Five cases that read the start had gone, because the
reset's own case names the same values; the machine showed that a wrong lens or a wrong layer at the start alone was noticed by no test it asked. One case compares the two now. Four faults at the
start (another lens, two other layers, a phase already chosen), planted one at a time: no case of this file turned red before, this one does each time.

**Two questions more in cases that stay, for #891.** A case of the catalogue that went there, on a card that cannot go down, was the last to read the whole spoken name of a card that seats nobody. Its reviewer found it: "0 seats"
could be said aloud and no test would hear it. The case that asks the seat chip reads the cake table's name now. Two faults that say "0 seats" each turned it red; without the line it stayed green.
The case on clearing the lights says that the whole rig comes back and asked the counts alone, before #891 as well; the case that went there asked it of the sister function that is gone. It asks for an
imported light too: two faults that forget the imported lights each turned it red.

**One row more in a table, for #868 (T-1135).** A browser that reports 0 GiB of memory has said nothing about it. The row `memory 0` of `native-work-budget.test.ts` asked for that through the field `reason`, which
left with #868 because nobody else read it; since then the row gets one worker either way. The machine found it on going over the steps that are live. The table of browsers that say too little holds eight
processors and 0 GiB now: two faults that take 0 for a real answer each turned it red; without the row the file stayed green with both.

**Asked a second time.** The machine was mended after that: a case that let a break pass had not always been asked with its file loaded afresh, so what an earlier case had left in memory could hide the break. In its finished
form it asked 37 of the 43 shortened files from the start; the other six were answered by reading. Cases that go were the only ones of their file to notice 4,614 breaks, counted with a few files of other steps that were asked in the same
groups. The tests that stay notice 4,609 of them. The five others: two at the start of the cockpit's store and two in what clearing the lights remembers, which the fourth case and the question above ask (the code
that was asked did not hold these two yet), and a handle for tests on the rail of the lenses, which a browser case looks for. Of `piece-identity.test.ts` every break that its cases noticed is held; 341 plain values in the
code under it had not been asked when this was written.

The seven cases on the camera's views that T-1007 kept in `bookmark-store-navigation.test.ts` go here: `bookmark-store.test.ts` and `camera-animation.test.ts` ask the same.

**Seen on the way, not changed here**

- The length of a window on the When ribbon is rounded to whole minutes, and its test file does not ask for it: with the rounding taken out nothing in it turned red, before or after.
- That a late answer moves nothing once another layout is open is noticed by one case only of the log's own tests.
- The first value of the store that holds the room's size has no test of its own; the case that seemed to ask read what the test itself had put there.

On GitHub's machines, on one tree with every finished step of the clear-up, the first seven of the nine commits of this half among them:

- `scripts/check.sh`: the lint of what changed, the types, and the web tests that the changes touch: 1,256 files, 24,586 cases pass, 44 skip themselves there.
- The lint and the types of every package, and the browser cases: 435 pass, 54 skip themselves there.
- Fourteen faults were planted, one at a time, in the code that the four new cases ask, four for the two questions more and two for the row more: each turned a case red.
- Everything runs again in the pull request's own CI.

To see what a file held: `git log -p -- <path>`. Going back: a plain revert, which was tried.
