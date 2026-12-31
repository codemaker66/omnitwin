# T-1138: code of the web app's 3D parts that nothing uses

- Status: In review, in the pull request that adds this file, together with T-1142 and the last part of T-1139.
- Impact: 1. Effort: small. Dependencies: none. No change to what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026. The owner said yes on 28 December to taking out what it proved is not needed, in small
  steps, with the site looking and working the same.

## What went: 1,549 lines, in 93 files

All in `packages/web/src`: the drawn hall, the furniture models, the cloth, the surveyed rooms, the opening show, the walkthrough and the captured rooms.
In six commits, in this order:

1. 261 lines. A second copy of the photographs' lift of the dark tones, worked out on plain numbers for its own tests; a wainscot texture that nothing
   draws; a function that turned a data address into a file. **The built site stays the same to the byte.**
2. 57 lines. A setting in a capture's address that was read and then ignored, fields of the ornaments' and the furniture's helpers that nothing reads, two
   checks that repeat one made just before.
3. 440 lines. 14 functions, one constant, five types and one property without a reader: the cloth's drape and wave on plain numbers, a polygon clip, the
   scanner's forward direction, where the room camera looks, an outline wound for the planner, a door builder whose caller is gone, and small ones. Banner
   comments, and comments that only say again what the next line says. **The built site stays the same to the byte.**
4. 287 lines. Labels on the furniture models that only their own tests read; seat counts, waves and beats of the opening show; a second name for the sun's
   shadow; settings of textures that repeat what three.js sets by itself; two reports of the walkthrough's model, timed and kept for nobody; checks that
   repeat what the caller or the reader of a record has just asked; five style lines with nothing left to act on.
5. 455 lines. The old chair drawn in code. The crafted models come first, and every chair of the catalogue has one.
6. 49 lines. The number of points for a moving view of a captured room, which was worked out, handed on and never read.

48 lines are written back shorter, because what went stood in the middle of a line. Two comments of the walkthrough named a script that is gone and now name
the one that took its place.

**The last part of T-1139 goes up here too:** 186 lines in 16 files that draw with three.js or that belong to them. 33 names that a file handed on without
owning them, banner comments, and four idle pieces: a pulse for the measure's first dot by an animation that no style sheet has, two settings that turn off a
light's shadow which is off to begin with, a second call for a new frame when the cutting plane moves, and removing a saved viewpoint, which no screen offers.
It stands here so that one run on the graphics card covers all of it.

## How it was shown that nothing uses them

- Each name was searched for in the whole repository: code, tests, tools, workflows and living notes. One dated plan still names one of them.
- The site was built on one of GitHub's machines at every commit and compared with the one before. The first and the third commit change no byte. The second
  changes six files, the fourth five, the fifth two, the sixth three, T-1139's part two; together they are 9,737 bytes shorter.
- Geometry, materials and textures were built before and after, outside the browser, and every number compared to the last bit: 17 furniture models with
  three shadow settings each (610,497 values), the hall's sun, street light, builders and light model (25,870), the opening show of a dinner for 180 frame by
  frame in four ways, the ceilings, the repair and the cut of the walkthrough's model over 20,000 cameras, the cloth at 1,809 moments, the Saloon's record
  (5,169,880 together). Nothing differs but the fields that went.
- All 47 pieces of the catalogue, five looks each, are handed on to be drawn as before.
- The style lines: 167 style sheets, 14 sizes of screen, with and without reduced motion. The one other answer is the size of letters in a button that holds
  no letters.

## Left in, and why

Of the 81 places that the reading named, 43 went whole and 7 in part. One was gone already. 30 stay:

- 14 need lines written anew, in the code, in a caller or in a test. This step only takes out.
- Two wait for a later step, because T-1137 changes the same files: the module that links the walkthrough to the planner (533 lines, called by its own test
  only) and a placeholder line.
- Three hold a rule through their test: a room's alignment that is trusted, the note card that stands still under reduced motion, and a doorway's middle.
  Of the last the reading said that another test holds it. Measured, that test misses a slip of up to 10 cm outwards.
- Eight are there for a reason: a part of the real sky, the coordinates the drawn floor stands on, the one place that says how the scan's axes turn into the
  room's, the way the walkthrough reads its address, a guard on a worker's answer, clipping planes whose comment names a trap, the sources of the survey
  files, a flag without which the first picture changes.
- Three win nothing or could not be proved here: a height that would come out a hair off zero, an effect that may start the cloth's fall a frame later,
  settings whose removal would save no line.

## Test cases

36 cases went: 34 with the code they called, and two that asked a second check or a list that is gone while other cases hold the same number (the hall's
five windows; walls that do not match the outline). Five more went with T-1139's part. Two new ones came with a commit of their own.

Every removed line was read twice more, by two readers, for a name, a number or a rule of the product that nothing else held. Four were found. The doorway's
middle went back in with its code. The other three are sums that a removed test had asked about in passing; that commit asks about them again, 25 lines in
three test files:

- the first scan's pose, turned for three.js, looks level. It holds the turn of old bundles with six pictures for each viewpoint; today's panoramas do not
  use it;
- the head of an arched window at half its half-width stands where a semicircle does;
- the light given back to a photograph is nothing for a colour that the grade takes under zero. The shader's own graph is asked.

Each of the three was seen to fail with a fault put into the product line it speaks of. For the outline of the Grand Hall in the planner faults were put in
on purpose too: the tests that stay notice them.

T-1135 had left another number less closely held than before: the 80 milliseconds before the note on a set of tables that does not fit. The eleventh commit holds
it again where the note is drawn (`GhostSet.test.tsx`): none after 79, the note one millisecond later. It fails with 79, with 81 and with none.

Last, a machine broke the code that stays, place by place, and asked which breaks only a removed case had noticed. One was left: the tint of the hall's moods
(`setSceneGrade`). It is weighed so that a grey stays as bright as it was, and that sum had run only inside the cases of the photographs' light. The twelfth
commit gives it a case of its own (`scene-grade.test.ts`). Ten faults, planted one at a time, turn it red.

## Checked

On GitHub's machines, on the first nine of the twelve commits (the last three change tests only):

- `scripts/check.sh` passed: lint, the types, and the 567 test files that the change touches (11,825 cases passed; 22 run only under conditions of their own).
- the types of every package: passed.
- the site was built ten times, before the row and after each commit, and compared; the four test files that read the built site passed (93 cases).

On a desktop's real graphics card, the site before and after, with a second set of the site before, because light and cloth move: the opening show at seven
moments, the hall by day and at night from four places, the room in the evening from four, and by day at a phone's size from two, the Saloon in the planner
from three, and each of the ten chairs at a table. Between old and new the mean difference is 0.1 to 2.0 steps of 255, between old and old 0.2 to 1.8. In full
size only the folds of a tablecloth could be told apart, and they fall differently from one load of the old version to the next too. Not in these
pictures: the walkthrough, which CI's browser cases open, a chair under the pointer, and a cloth while it falls.

1,098 pages that the browser cases opened were drawn with the style sheets of before and of after, by the check that the record of T-1139 describes with its limits:
8,784 drawings, and in none does a place or the picture of the first window differ. What the 3D canvas shows is not in those; it is in the pictures above.

The last three commits came after that run. Their five test files were run by themselves on the state of this request: 57 cases, all pass.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.
