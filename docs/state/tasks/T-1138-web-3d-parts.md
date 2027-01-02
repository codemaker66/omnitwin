# T-1138: code of the web app's 3D parts that nothing uses

- Status: In review. The first request, together with T-1142 and the last part of T-1139, is live (#878, live since 29 December 2026, 18:49 UTC). Of the two that follow it, the first is live as well (#912, live since 1 January 2027, 15:33 UTC) and this is the second; their section stands at the end.
- Impact: 1. Effort: small. Dependencies: none. No change to what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026. The owner said yes on 28 December to taking out what it proved is not needed, in small
  steps, with the site looking and working the same.

## What went in the first request: 1,549 lines, in 93 files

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

## The next part: what the reading named beside the first 81 places

- Status: In review, in two pull requests: the first is live, the second is this one.
- Impact: 1. Effort: medium. Dependencies: the first part, T-1142 and T-1143, which changed the same files. No migration, no setting.
- What the site shows or does stays the same.

### What goes: 4,313 lines fewer, in 137 files

First request, 2,710 lines in 90 files. Nothing of it changes what runs in the page:

1. 1,124 lines. Test cases that repeat another case, that can't fail, or that check the compiler or a library; banner comments and lines of headers that
   point at tasks of a July plan. In product files only comments differ, and one type loses its second,
   exported name.
2. 605 lines. Functions that only a test called, with that test: the second copies, in plain numbers, of what a shader draws (the hall's fades and spill
   of light, the coping, the gilt line, the glow of a cut, the glass, the photograph's detail layer, the easing at a near wall's cut, the mask that
   hides the scan's own floor under the photographed one); three questions about a piece in the hand; three functions of the guided tour, which no page shows today; names that a file handed on
   without owning them.
3. 19 lines. A command line of the graphics card's receipt that nothing starts.
4. 962 lines. A copy of the walkthrough's speed test, 965 lines long, that only one test of the gate's tools read; the test writes a line of its own now. The
   speed test itself is held to its reviewed fingerprint as before.

Second request, 1,603 lines in 73 files:

5. 249 lines. The drawn hall and the surveyed rooms: counters and figures that nobody reads, a glass brightness that was always one, wainscot panels that
   were worked out as an empty list, the second try for a surveyed room that no screen offers, the scans' raw reliefs that stayed in memory beside the
   geometry made from them.
6. 237 lines. The planner: a second preview of a cloth that can't be reached, the signal for chair models loaded from a file (no planner piece is one), a
   switch that only the older renderer of three.js reads, four materials that no piece wears, options that no caller sets, two names that
   nothing takes, and what the opening show writes down and never reads.
7. 298 lines. The walkthrough: two dials for the panoramas that have stood at "no flip, no offset" since July, a line of room sizes that no panel shows,
   the guided tour's answers for stop numbers from outside, guards against graphics contexts that three.js no longer makes, options with one value each.
8. 813 lines. The walkthrough's floor map: hiding its marks behind walls, which was built and never switched on, and guards for positions that are not
   numbers.
9. 9 lines. The opening show remembered a layout that had loaded before anybody asked for the show. The planner finds it by itself.
10. 3 lines more. One check of the floor map's marks asks five of them instead of three, none right underfoot, where a mark has its full weight anyway.
    With the old three it stayed green when the first mark was never written, and when the number of marks came out a quarter too small. It is red now
    for both, and for each of the five that is never written.

### How it was shown that nothing uses them

- Every name that goes was looked up in the whole repository: code, tests, scripts, workflows, the new planner's package and living notes. Dated plans and
  papers still name some of them. The branches that wait were asked for the same files; where one of them uses a thing, it stays. One is
  the exception: #485 passes a scale to a function that no longer takes one, and uses the older helper that mounts a 3D scene in three test files. It
  needs a small mend when it is taken up again.
- The walkthrough's positions come from one file, which is checked before the viewer opens; the checker in use refuses what is not a finite number. So
  the guards for such positions could never act. The floor map's brightness was worked out by the old and the new code for 12,000,001 random pairs of
  points: no bit differs.
- The show's old and new memory went side by side through 12,000 random orders of 24 events each (layouts that load, fail or are empty, edits, a change of
  layout, presses, reduced motion), with the planner on the page only while nothing loads and no read has failed, which is the page's own rule, and in this
  run as soon as that was so: no difference, and the show was asked for in 3,171 of them. Without that rule 274 of 12,000 orders differ, so the comparison can see a difference.
  One case lies outside it: a layout that a second read finds empty before the planner has come. The old memory would have asked for a show of nothing
  there; now none is asked for.
- What a shader multiplied by one or added nothing to gives the same number to the bit. A graphics driver may still order the panorama's division
  differently; the largest slip that allows is the last bit of a 32-bit number, two ten-thousandths of a picture point in the sharpest panorama.
- The length of a cloth's speed is worked out by the language's own function now. It can differ in the last of 16 digits before it goes to the shader as a
  number of 7.

### What nobody holds, and nobody held before

The copies in plain numbers were tested against themselves. A mistake in the shader beside them would have left those tests green. So these drawn rules have
no test of their own, as before: the fades, the spill and the lift of the spaces past the open doors of a cut wall; where the coping and the gilt line are drawn; the glow of
a cut wall; the glass's mirroring by angle; which picture of the detail layer a wall reads; the easing with which a near wall's
mouldings just under the cut take the cut's line; the band and the outline of the mask that hides the scan's own floor under the photographed one. Where a shader reads a named number and only the
copy's test had asked about it, a direct check of the number took its place; the ceiling of the lift and
the two glows of a cut have none, as before.

That a panorama of the walkthrough is drawn the right way round was held only as far as its two dials stood at "none". With the dials gone no test asks it.

### Kept from the floor map's hidden marks

The walls hide nothing on the walkthrough's floor map: from one viewpoint 37 of the 83 marks of the same storey stand behind walls and show through. What was
measured for a cure in August, for whoever takes it up:

- The building's model has to be drawn after the panorama (which is drawn without depth) and before the marks, write depth and no colour, and show both
  sides of its faces.
- It has to stand 0.25 m lower. The model's floor lies under the marks' floor at 148 of 149 viewpoints, 0.116 m in the middle; at one it lies 0.092 m above.
  With 0, 0.10, 0.25, 0.50 and 1.00 m the same 37 marks were hidden.
- Building it takes 123 to 161 ms and about 5 MB of the card's memory, so it has to be kept from one step to the next. Asking a ray for each mark takes
  about a second.
- Only where the viewer already draws the model between two viewpoints: weaker devices never load it.

### Left in, and why

Of the 146 places that the reading named for this part, 103 went whole and 18 in part. 16 stay, and 9 wait: they belong to the sky and the view outside
the windows, which come out better first. The two commits on the graphics gate's tools belong to other parts of the reading; they travel here because they
owe the same run on the card.

- Seven would need as many new lines as they save, or a change in ten places and more: small copies of a sum, a handed-on name, a helper with two names.
- Two groups of cases that read source text stay, because each is the only one to notice a fault: the size of a tablecloth's preview, the preview of a
  place setting, the Rooms button and the measure button standing in the same place.
- The count of a surveyed room's 304 files is the only thing that notices a file missing from the record and from the folder at once.
- The walkthrough's floor map lies a hair under the rings a visitor steps on. The case that asks it is the only one to notice when the hair changes sides.
- A function of the opening show that only its test calls today. A branch that waits (T-870) calls it.
- The number of neighbouring views that are made ready ahead was named as a setting with one value. It has two callers with two numbers.
- The model's place under its dots in the walkthrough is pinned at zero. A trial value left in would move it, and nothing else would notice.
- Of the hand-made model of the walkthrough's panels, the part that places the first-steps card beside the Rooms button stays, with five sizes of screen
  that the browser cases don't measure.
- A style rule left from a button that is gone hides the opening show's Skip at once when the planner's tools are cleared away; everywhere else the Skip fades
  out. Without the rule somebody would see a difference, so it is for a change of its own.

### Test cases

2,132 written ones before and 1,907 after, in 107 test files with the gate's two, for both requests with the commits that travel along. As the runner counts them, each row of a table by itself: 2,656 in the web app's 104 changed test files before, 2,421 after with a new file; the 20 cases of the gate's test that read the copy stay. 16 of them
(`room-selector.test.ts`) are skipped wherever the walkthrough's bundle is missing, in CI too, before and after.

Then the code that stays was broken on purpose, one place at a time, and the old and the shortened tests were run side by side against each break:
4,343 breaks in 57 test files. The old tests notice 2,387 of them, and 2,376 of these are noticed by what stays: 2,027 by a case that stays word for word,
311 by a shortened one, 38 by a case in another file. Of the other eleven, seven stood in functions that go with their cases; one moves the floor map in
the drawing order and leaves it above both panoramas, as it must be; and three were noticed by nothing that stays. For each of these three a check
was added that notices it: half the gilt line's width, a building without a surface, the height of the eye above a mark.
Those breaks never left a term out of a sum. Tried afterwards, that showed two more, both asked now: one direction across the floor in a mark's brightness,
the other in the distance to the next viewpoint.
The old test files were asked once more with a later version of the tool (how far that went stands in the request's text). That showed one more: the refusal of a surveyed room whose
outline crosses itself. The bow tie that the rule's own test draws has its walls start at z = 0, where a plus for a minus can't show; only a case that goes
asked it with the Saloon's corners. `room-frame.test.ts` asks it with them now.

That run breaks the code in memory, so it can't see a case that reads the source from the disk. One such case looked for seven words in the painter of the
plain floor's planks and went. `grand-hall-textures.test.ts` is new and looks at what is painted: every line of planks from top to bottom, every second one
half a plank on, the end joints, the wear down the middle, the glints, the repeat. Thirteen faults planted in the painter, one at a time, each turn it red.

### Three commits of T-1144 and T-1139 that travel with the first request: 402 lines net

They belong to the two steps that took out tests and helpers of the web app. The rule for the check on a real graphics card goes by a file's folder and by whether it
imports three or React Three, and it asks for one for some of their files, so they come with this change.

**T-1144, first request: 200 lines net, in 13 test files** (211 out, 11 in). In the nine files of the table the runner counts 249 cases before and 234 after.
Two checks come. The picture that goes with a guest's plan is made of the scene on the screen (`send-layout-request-ownership`), and a phone's room has no dome
(`RoomMesh.shell`). T-1144 had asked for both only as words in the source; those two cases go. Each fault was planted by hand and turns its new check red.

| Test file | Lines out | In | Cases before and after | What goes | What still holds it |
| --- | --- | --- | --- | --- | --- |
| `editor-store` | 16 | 0 | 58, 57 | a scene put into the store and read back, and banners | it could not fail; the case that a reset keeps the scene stays |
| `CameraRig.showcase` | 13 | 0 | 33, 32 | one case that is a row of the list above it | that list of three |
| `interior-camera` | 1 | 0 | 37, 37 | a looser limit under the exact distance | the line above it |
| `furniture-motion` | 20 | 0 | 34, 32 | two looser cases on how fast a piece comes to rest | a snap rests within 32 frames; a late frame is compared with the exact distance |
| `native-addon-sort-culling` | 26 | 0 | 16, 15 | a case that works out two sums written in the test and never calls the add-on | it could not fail; the add-on's own lines are still asked for one by one |
| `native-cpu-sort` | 24 | 0 | 12, 9 | three cases on the sorting itself | `native-cpu-kernel-direct`: the whole order, the ties, the refusals |
| `planner-interaction-floor` | 17 | 8 | 5, 5 | a tidying-up of graphics memory that no case used | every check stays |
| `table-group` | 71 | 0 | 47, 41 | six looser cases on chairs round a table, and banners | the same file, `round-chair-capacity` and `table-group-imported-defaults` |
| `theatre-layout` | 6 | 0 | 7, 6 | a full room of 21 by 10 metres: 20 rows, 280 seats | `theatre-rear-walkway`: the same for the Grand Hall as scanned and as drawn before |

- The check that stays was written beside each of the 28 checks that go, with its line and its value. It stands in the same file, or in one that T-1144 does not
  touch (`native-cpu-kernel-direct`, `round-chair-capacity`, `table-group-imported-defaults`, `theatre-rear-walkway`).
- Every line in them that holds a pin or the patch of the splat add-on stays. The seat and row figures of the Grand Hall are asked where they were, in `theatre-rear-walkway`.
- By hand: 8 times one place in the product was broken, and each time a case that stays turned red. By machine: 336 small breaks, one at a time, in the functions that
  the removed lines name in 6 of the nine; the old and the shortened files noticed the same 167. For `CameraRig.showcase` 44 of its 71 breaks were run. The other three
  were not run that way: one changes only in headings and detours, one reads the add-on's source, and one tests the sorting that its own test file holds.

**T-1144, second request: 60 lines net, in 4 test files** (62 out, 2 in; 58 cases before, 54 after).

| Test file | Lines out | In | Cases before and after | What goes | What still holds it |
| --- | --- | --- | --- | --- | --- |
| `RoomMesh.floor-outline` | 53 | 2 | 19, 16 | the proof that an earlier change altered nothing in two rooms, with the old way of drawing kept beside it | where the floor reaches, and what each point of it shows, are asked for in every room as before |
| `CockpitSceneOverlays` | 7 | 0 | 22, 21 | a case on the Flow lens | three later cases of the file include it |
| `contact-shade` | 1 | 0 | 10, 10 | one answer compared for two shapes | the line above shows that the two shapes are equal |
| `InkArchitectureLayer` | 1 | 0 | 7, 7 | a comment with a wrong scale | no check goes |

**T-1139, second request: 142 lines net, in 19 files** (212 out, 70 in). The only one of the three that changes product code.

- "Prefer trees", an argument that five functions passed on and none read. The source of every tile stays the plain capture.
- The room of the helpers for overlaps and walls must be given now. Every call of the product gave it; only tests leaned on the Grand Hall. A call that forgets it no
  longer compiles.
- The total weight of a room's tiles as a function of its own, the eye's height under a second name, the tape's label written twice, a second picker of the same paths,
  and room for a case in a splat file's size that is refused some lines earlier.
- Banners in two components, with the line number that a test keeps of one of them.
- The runner counts 270 cases before and 262 after in the eight test files it changes. Four of the eight that go asked functions that go with them; the other four
  gave the argument as "true".

### One commit of T-1139 that travels with the second request: 832 lines net

It belongs to the step that took out pages, helpers and stores of the web app. Twelve of its files lie in a folder of the 3D code or import three or React Three, so the
rule asks for the check on a real graphics card, and it comes with this change. 22 files, 861 lines out and 29 in.

| What went | Lines out, about | Why |
| --- | --- | --- |
| a door from the showroom to the planner (`compose-link.ts`), with its test | 512 | no page opened it; only its own test asked it |
| the store of the old catalogue drawer | 107 | no screen could open it, so the camera and the command deck asked a value that was always "closed"; the furniture panel keeps its own state |
| helpers on the window of two development pages | 65 | no script, browser test or note calls them |
| the camera's edge scrolling, and 17 of 20 names that `CameraRig.tsx` handed on | 42 | nothing called it; three names stay for a page that another change works on |
| banners and notes about code that has gone, in the camera and the selection | 43 | comments; two that say why something is done stay |
| the selection box's two corners in screen points | 26 | stored and not read: the box is drawn from its two points on the floor, and the pieces in it are chosen from the pointer's places, which the selection keeps itself |
| a flag beside the browser's own menu in the selection | 12 | both of its answers ended the function in the same way |
| two scene cases on how a room arrives | 27 | the room hook's own cases ask both; one break in the hook turned two of them red |
| two camera settings that repeat the library's defaults, a waiting frame round a model that does not make it wait, a device class set by hand | 20 | the case that read the two settings now asks that nothing switches them off; no setting offers the device class |

- The runner counts 191 cases before and 164 after in the nine test files; 15 of the 27 stood in the file that went whole.
- Small breaks in the code that stays, one at a time: the two floor points of the selection box, Enter in the catalogue and the room's arrival each turned a case red.
  One went unnoticed, before as well as after: no case asks that a right click keeps the browser's own menu away from the plan.
- `docs/engineering/surveyed-rooms.md` names the helpers of the development page that are left.

### The last small findings of the web app, the part that draws: 226 lines net, in 45 files

It belongs to T-1139's last part and travels with this change, because 30 of its files draw with three.js or belong to those that do. 340 lines go and 114 come back.

| What goes | Why nobody sees it |
| --- | --- |
| The scan decoders could be called off by a signal | The one caller, their worker, never gave one. A scan is called off by ending its worker, and a case holds that |
| The tour's way to read its address under a router of a kind that the app does not have | The app has one router. Six test files of the tour name another kind, and there the rendered address is read, as before when the history did not say |
| The number beside the ink's own opacity | It was written with the material's in one line and read once; a new room has a new material, which begins at 0 |
| The dispose of a geometry that never reached a card | It is made and dropped in the decoder's worker, where there is no renderer to listen |
| The gilt of the cut hall as a setting of three looks | The same colour in all three |
| Functions that only called another: a piece's scale, the changed pieces of a shared layout, a colour, a turn of a chair's back, the root of an island | The other one is called |
| A function that copied the ornaments' materials field by field, to leave out empty ones | None is ever empty: every material is written out in place |
| Values with one reader or none: an argument for a scan's address that was thrown away, a size of the density patches for when there is no replay, a second name of the cutaway's planes, two names of one limit, a line of words from before the viewer | Each caller was read |
| Options of the room's set-up show for a second direction | There is one direction, and it gives what the type now asks for |
| Five cases that looked for words in the source of the lazy pages and of the packing, and one on the height of a panel that nobody draws | The lazy pages' own test runs them; the packing's other cases ask for the packages' names more strictly, and the check of the built site asks for the files themselves |

- 93 small faults were put into the code that stays beside the cuts of this part and of the one before, one at a time, and the test files beside it were run against each; 65 turned a test red. The other 28 were noticed by no case of those files, before the cut or after it. For two of them, in the scale of a piece, a case that reads the source from the disk still counts the calls.
- Two living notes say how it is now: the one on native splats and the one on the tour's address.
- The list of everything the tour can say has had a test of its own since T-1179, with an example for each function. The example of the line from before the viewer goes
  with the line: 47 cases before, 46 after. The counts of cases further up were made before that test was there.
- Left in, because it touches what is drawn or guards it: the drawn floor's buffer, the check of a tile that a worker hands over, the frame in which the cloth takes its place, the
  planes of a cut, and what turns the scan's axes into the room's.

### Checked

On GitHub's machines, on one tree with every finished step of the clear-up, these commits among them:

- The whole suite of the web app: 24,589 cases in 1,258 files pass, 46 skip themselves there.
- `scripts/check.sh`: the lint of what changed, the types, and the tests that the changes touch.
- The lint and the types of every package, and the browser cases: 435 pass, 54 skip themselves there.
- Everything runs again in the pull request's own CI, and with it the check on a real graphics card.

The second request, commits 5 to 10:

On GitHub's machines, on one tree with every finished step of the clear-up, these commits among them:

- The whole suite of the web app: 24,823 cases in 1,265 files pass, 46 skip themselves there.
- `scripts/check.sh`: the lint of what changed, the types, and the tests that the changes touch.
- The lint and the types of every package, and the browser cases: 438 pass, 54 skip themselves there.
- Everything runs again in the pull request's own CI, and with it the check on a real graphics card.

To see a file again, take the commit before the first one of this part: `git show <first commit>^:<path>`.
