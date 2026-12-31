# T-1139: code and styles of the web pages, the editor and the stores that nothing uses

- Status: In review, one request after the other. Live are the first, the styles of the pages, the stores and the editor's code (#875, live since 29 December 2026, 14:07 UTC), the second, the helpers
  (#884, live since 30 December 2026, 11:28 UTC), and the third, components, pages, stores and hooks (#891, live since 31 December 2026, 09:39 UTC). This is the fourth and last, the small findings of all folders: its
  section stands at the end.
- Impact: 1. Effort: small. Dependencies: T-1135 goes first: it takes out the only checks of a number that the third commit holds again. No change to
  what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026; the fifth step of the clear-up that began with T-1131. The owner said yes on
  28 December to taking out what it proved is not needed, in small steps, with the site looking and working the same.

## What went in the first request: 1,444 lines, in 100 files

All in `packages/web/src`, but nothing in `packages/web/src/lib`, which had its own step (T-1135). Fourteen of the lines come back shorter, because what
went stood in the middle of a line: 12 in product files, two in tests. With the checks that were added and the notes in five files put right (below) the step
is 1,405 lines shorter.

A third part, 186 lines in 16 files that draw with three.js or that belong to them, goes up together with T-1138 and is written down there.

**First commit, 442 lines. The built site stays the same to the byte.**

- Code that nothing in the product calls: a second question whether a wall or the dome can be seen, two sets of fade edges for the walls, a list of the
  other people in a plan, two helpers meant for tests, five colours, a second declaration of the sign-in key.
- Names handed on by a file that does not own them: 19 of the room timeline's and the cross marks of the clash stripes.
- Banner comments, and comments that only say again what the next line says or are no longer true. Comments that give a reason, a source, a measurement
  or a trap stay.

**Second commit, 1,002 lines. The built bytes change; what a visitor sees and does does not.**

- Style rules that match nothing, never win, only say again what holds anyway, or reach only what nobody can see: the first form of the planner's command
  deck and the planner's old top bar, the stock ledger that is gone, a filmstrip button, a proof grid, a plan-view title, focus rings and soft fades
  that a rule for the whole site already gives or switches off, colours that a parent or another sheet gives, ten register colours that nobody reads.
- The badge for generated furniture, which drew nothing in every case, and the rail's note of its own place, which nobody read.
- Members of stores that no screen calls: a category tab, the open state of a menu that has gone, clearing all guide lines at once, switching the measure
  and removing one, asking whether a piece is chosen.
- A second preview panel in a dock that is not on the page during a preview, a tone for AI drafts that no screen sends (the server's side stays), options
  of the planner's controls that nobody passes, a pointer note of the timeline that was only written, the convener's voice preload, four data marks, a
  default export, a slider's code in a stand-alone page.
- Checks that can never be the one to answer: for a window or a page in code that runs in a browser only, for a room outside its own list, for an index, a
  date or a number that the next line or the step before already turns away.

## How it was shown that nothing uses them

- Each name, class, test id and data mark was searched for in the whole repository: code, tests, tools, workflows and living notes.
- First commit: each of its 28 product files was built alone with the site's own bundler, before and after. All 28 are the same to the byte. The whole site was built too, at three points: after the first commit all 2,787 files are the same to the byte.
  After the second 25 of them differ, 14 style sheets and 11 scripts, together 14,351 bytes shorter.
- Style rules: the elements that a rule names were looked up, and the rules that win over it, with weight, order of loading and `!important`. Then the pages were drawn. 488 browser cases were started on the site as it was before: 54 were skipped, most of them because they need a database or the live
  site, and three stopped because they count the recorder's own connection. A page was kept, with its markup and its sheets, whenever it held an element that no
  page before it had: 1,101 pages, 1,098 of them with a sheet that changes; on 596 of these a rule that goes names an element. Each of the 1,098 was laid out
  twice, with the sheets of before and of after: at its own size, at four sizes from a phone to a large screen, twice with the print styles and once with the
  system's high-contrast colours. In 8,784 drawings 3.1 million places of elements and pieces of text were compared, and the picture of the first window dot by
  dot, without photographs, most icons and the site's own typefaces. **None differs.** As a control every twentieth page was moved by three dots: noticed in all
  440 drawings of the site's 55 pages among them. The elements that the rules name were also read as values, as they stand, hovered, focused and pressed: 57,928
  readings. Of this step's 132 selectors 89 name nothing on the kept pages, 28 give the same value without them, and 15 give another one that changes nothing that
  is seen: the command deck's first form (another sheet hides most of it), ten colours of the register that nothing reads, and "keep this together" for guest
  tables and cards on a screen, which only print obeys, where a print rule still says it. 32 of the 89 belong to parts that no kept page shows: 14 to the stock
  page, whose 20 cases were skipped, six to the ribbon, twelve to others; there only the reading of the rules stands. The state that was drawn holds the steps
  beside this one too (T-1135, T-1137, T-1138, T-1142). Two of the four parts of that run ended red for one reason: the check of the values took three steps of an
  animation that goes with T-1142 for selectors. Not looked at this way: movement, photographs, colours below the first window, and what the 3D canvas and the
  changed scripts draw.
- The time reader of the ribbon, the quiz, the convener, the hold's date and the diary's undo list gave the same answers before and after on 84,440 made-up
  inputs. The hold's date and the convener were given only what can reach them: a date that cannot be read is turned away when the server's answer is
  read, and nothing sends the convener an event it does not know. The other checks were followed by reading.
- None of the stores touched here is kept in the browser, so nothing that somebody saved changes its shape.

## Left in, and why

Of the 143 places that the reading named, 40 whole and a part of ten more:

- 27 need lines written anew, in the code, in a caller or in a test. The first two commits only take out.
- Four are called by tests that the reading did not name, or whose cases hold a rule: the hall's window bays, the event kind in the room's facts, a mark of
  the saving, the switch that gives the reset something to reset.
- The site's own safety net for people who asked for less motion, and the planner's twin of it: a style that the toolbox puts in could win.
- A guard on a list that is kept in the visitor's browser, and a comment that gives a reason after all.
- The record of where the generated furniture pictures came from: the pictures are still there.
- Four that could not be proved without a browser: a fade between two gradients, a spoken label, a hairline shadow, a rule against the blue mark while
  dragging.

Of the badge the case stays that says nobody sees the stand-in line: it is the owner's rule.

## Test cases

40 cases went with the code they called: 12 and 28. The rules beside them keep their tests: M and Escape for the measure, one tool at a time, nobody sees a
stand-in line.

Every removed line was read once more for a rule of something that stays and that nothing else held. One was found: the badge's case was the only one that
minimised the truth panel and looked whether it still keeps clear of what stands in its way. A new case holds that with the command deck. It fails when the
panel goes back to its first place on being minimised. The rail's two distances for putting a piece back (96 and 16 pixels), planned and never wired, went
with their file.

T-1135 left two numbers held less closely than before. One is the smallest floor area per guest at round tables (1.1 square metres), which decides whether
staff read tight or over capacity beside the estimate on a proposal: two checks here hold it again, from both sides. The other is the 80 milliseconds before
the note on a set of tables that does not fit. Its test belongs to the 3D parts, so the step after this one, T-1138, holds it again.

## Notes put right

The last commit changes only comments: the rail's own note and its test's, the caption of the resolving room, the hallkeeper's register, which has one
arrangement left, and the planner's smoked surface.

## Checked

On GitHub's machines, on the first four commits; the fifth changes only comments:

- `scripts/check.sh` passed: lint, the types, and the 483 test files that the change touches (11,381 cases passed, 14 are skipped there as before).
- the types of every package: passed.
- the site was built before, after the first commit and after the last; the four test files that read the built site passed (93 cases).

## Second request: helpers, data and constants of the web app that nothing uses

- The same source and the same yes; 92 more findings of the reading, nearly all in `lib` and `data` of `packages/web/src`, with the tests that only ask them.
  The one in `api` stays: no file of that folder changes. No change to what the site shows or does, no migration, no setting.

### What went: 1,689 lines net, in 87 files

**First commit, 353 lines net. The built site stays the same but for the name of the commit that every build carries.** Comments that say again what stands beside them, checks that cannot fail or that
another check holds, and two types written out a second time. Not one of the 3 product files in it runs a different program.

**Second commit, 795 lines net.** Code that nothing in the product calls, with the cases that only called it: the first overlap rule of the planner, whose
successor has decided since May 2026; a table of light levels, beam sums and exposure presets that no screen reads; the first interface of the layouts'
timeline; two lines of the room cards that no page prints; the day range of the timeline from before the views of a week and a month; three durations of a
caption, of which two stand in its style sheet and the third was used nowhere; a sentence about guest flow that no screen shows; three small helpers and six names handed on.

**Third commit, 546 lines net.** What runs is a little different, what anybody sees is not:

- options that nothing in the product sets: the start universe, voltage and power factor of the lighting plan, six measures of the theatre layout, the stock and the scale of a
  piece in hand, the threshold of the guide lines, the last hold of the camera tour, the height of the walking lines;
- answers that nobody reads: the seats before and after a replacement as numbers (the sentence says both), the seats an arrangement plans, three counts of the
  walking routes, the ends of a drawn line, the number of a leg of the camera tour, a load on a hanging point, two readings of a spring;
- one function where there were two or three of the same: the refusal of a move, "is it a dining table", the words of a name, the names of the three who make a
  change, the reading of a rig file's attribute, the endings of a splat file;
- a way round a server from before 24 September 2026, a move of the drawing page that the page never sends, guards against a clock that runs backwards, and three
  older measures of a sound beside the ones that replaced them.

**Fourth commit, 5 lines more.** Two rules that no test had asked, before or after, get a check: a closed room prints no dimensions on the front door, neither on its card nor
beside the first picture (on the live site every room is closed), and a sound's loudness counts its lowest tones less. Three notes say what is so.

**Not in this request:** 142 lines net in 19 files, four of them also changed here, that draw with three.js or belong to those that do. The project's rule asks for the check on a real graphics
card there, so they go up with the next change to the 3D code and are written down there.

### What stays, and why

59 of the 92 went whole and 5 in part. 8 wait for the change to the 3D code. 3 name what another one names. 17 stay:

- the twilights and the golden hour of the real sky, for the new planner; everything that belongs to the replay of a session or of the guests' walk;
- guards that are the only thing between a missing number and "NaN" on a screen or in the sound: the cost sums, the part sizes, the size of a saved piece;
- cases that alone notice something: a cap on how far the time machine goes back, a template that leaves the list of buttons, how far the big nudge goes, the
  colours of a refused place, the scale of a walking line;
- what needs new lines: the importer of a rig file, whose sentence on the screen would have to change with it, the brush for chairs, and the plan's numbers at the
  switches;
- what belongs to a file of another step, or to a page that another change is working on.

### Test cases

37 test files change. 968 cases before, 869 after, by the runner's own count: 108 titles go and nine come. Of the nine, one is new (a sound's loudness counts
its lowest tones less); the other eight ask in other words what a removed case asked. One case in each figure runs only when a folder of recorded sounds is
named. The 37 files were run on the state of this request: 868 passed, that one was left out.

### How it was shown

- Each name was searched for in the whole repository: product, tests, tools, workflows, notes and the new planner's folder. 52 exported
  names went; 1,482 named imports from the files that changed were compared with what those files still export, and none is missing.
- 146 small faults were put into the code that stays beside each cut, one at a time, and the test files beside it were run against each. 128 turned a
  test red. The other 18 were put into the code as it stood before as well: the same test files had not noticed them there either.
- What reaches the page from outside or is stored: a layout's day, a rig file, a list of guests, a saved piece. No reader of an old form went. An open tab from
  before keeps its own code; the server is not touched.

### Seen on the way, not changed here

- The importer of a rig file says that positions and addresses are "captured for reference". It shows neither.
- No test asks whether a page of the planner takes the lock by which another tab sees that it is open. What the other tab does with the answer is tested.

### Checked

On GitHub's machines, on one tree with every finished step of the clear-up, these four commits among them:

- `scripts/check.sh`: the lint of what changed, the types, and the web tests that the changes touch: 851 files, 19,155 cases pass, 22 skip themselves there.
- The lint and the types of every package, and the browser cases: 434 pass, 54 skip themselves there.
- Everything runs again in the pull request's own CI.

It lands as one commit; going back is a plain revert of that one.

## Third request: components, pages, stores and hooks of the web app that nothing uses

- The same source and the same yes; 112 more findings of the reading in `components`, `pages`, `stores` and `hooks` of `packages/web/src`, with the few files of `lib`
  and `api` that hang on them and the tests that only ask them. The site looks and works the same. No migration, no setting.

### What went: 1,623 lines net, in 93 files

1,823 lines go and 200 come back, because what went stood in the middle of a line or a test had to ask for what stays.

**First commit, 628 lines net.** Comments that repeat, and tests that ask nothing: the test file of a toolbar that no longer exists, a second and looser
test file of the device store, cases that another case asks as strictly (one of them now measures three times where it measured twice), cases that hold nothing. The three product files of code in it are, with comments and
types taken away, the program they were; of one style sheet only comments change.

**Second commit, 548 lines net.** Code that only tests and the gallery page of the development build used: a switch and a number field for two panels of
the new planner that never came, options that no caller passes, a table of picture quality per device by which nothing draws, with the value that the device store kept from it, a second way to empty the
lighting rig, a store step without a button or a key, a room offset that no camera read, and a switch of the toolbar's sounds that nothing pressed.

**Third commit, 183 lines net.** What runs is a little different, what anybody sees is not: a counter beside a mark that says the same, values and
attributes that nobody reads, choices that always go one way, and functions of one line with one caller.

**Fourth commit, 313 lines net. Styles, with one line of a test that named a class.** Rules for classes that no source file writes; rules under another
rule that wins or says the same, above all the planner's first grid and the first look of its rail; and rules that reach only what is hidden, what stands in
the flow or what cannot take the focus.

**Fifth commit, one case more.** No test asked that the planner's toolbox keeps its sign-in form away until a visitor presses Sign In; a reader of the first request found that. The
case is red when the form always stands there, and red when the press does not open it.

**Sixth commit, two lines in two cases.** The second request took out the one case that looked at the layouts' timeline before its midpoint, a speed test with 500 chairs. It held a rule
that no other case asks: a chair that has found its place in the next layout must not also stand in its old one. The code was broken place by place after that request had gone up, and that
showed it. The two lines hold the rule again, for a chair that finds the nearest place and, which no test asked before, for one that keeps its ID. Four faults were planted in the pairing, one at a
time: each is noticed by these lines and by nothing else in that file.

**Seventh commit, 17 lines in three test files.** Breaking the code in a second way, by leaving something out, showed three more rules of code that stays which only lines about parts that
went had asked. Two went with the second request: a spring that was set to its place at once moves again at its next target; the band-pass filter of the planner's sounds keeps what lies at its
centre and loses most of what lies far below it. One went with T-1135: a point on the time machine says who made the change, and not always the operator. Two cases get lines for them, and one
case is new. Eight small faults were planted in these places, one at a time: none was noticed before, and each is now.

**Eighth commit, 6 lines in one test file.** The case with 500 chairs was also the only one to notice when two chairs may glide to one place: the reader of the second request found that, by breaking
the code place by place, and wrote the small case that asks it now. With that fault planted no test turned red before; now this case does.

**Ninth commit, 6 lines in one test file.** A piece belongs to the group that the first row with its ID names, and two functions know that rule. The test of the planner's overlap sweep held a
copy of it to measure them by; the second request took the copy out, and since then the two were only held against each other. The reader of that request broke both alike and saw no test turn red;
the small case is the reader's too. One of the two broken alone is noticed as before.

**Tenth commit, 9 lines more and 3 fewer in one test file.** The first request had written a case of the panel that says what is shown anew, because the notice that the panel kept clear of had left
the planner. The old case set a phone's width, the new one none, and so nobody asked any more that the panel measures the screen it is drawn on. The case runs at a computer's width and at a phone's
now, and says where the panel stands. With a fixed size put in the place of the screen's own, none of the 45 test files that reach the line turned red before; now both widths do.

**Not in this request:** 832 lines net in 22 files, eleven of which draw with three.js or belong to those that do. The project's rule asks for the check on a real graphics card there,
so they go up with a change to the 3D code and are written down there: a door from the showroom to the planner that no page opens, the store of an old catalogue drawer that no
screen could open, and unused parts of the camera, of the selection and of two development pages.

### Left in, and why

Of the 112 findings 58 go whole and 9 in part (counting the ones that follow with the 3D code), 6 need lines written anew, and 39 stay:

- four where two places do the same thing: the place that would have stayed was broken on purpose, and not each break turned a test red (the reads of the
  event's schedule and of the figures, the list of stuck work, the end of a gesture on the plan);
- guards of the action log against a repeated or an unsendable entry, and three of its cases with an order or an answer of their own;
- the mouse handlers beside the pointer handlers: with the left button held, a press of the right one comes as a mouse event only;
- checks that only a browser or a person can judge: the sign-in's own button, a drawing's colours, a hidden text on a printed sheet;
- remarks that give a reason, two cases that alone hold how a popover behaves with less motion and in which order the borders of a panel come;
- what belongs to a file of another step or to a page that another change is working on, and words that people read.

Two style rules in the same places stay because taking them out would be seen: the one that hides the side panels in a narrow window, and the one that greys
the line about a mission that did not start. Both look like faults and are for a change of their own.

### How it was shown

- Each name, class, test id and data mark was looked for in the whole repository: code, tests, scripts, browser tests, workflows, living notes, the new
  planner's folder.
- 18 small faults were put into the code that stays beside the cuts, one at a time, and the tests that remain were run against each: 16 turned a
  test red. The other two turned none red with the old code and the old tests either: that the sheet with the whole catalogue is wide, and that a name in the
  rota opens the person. There the cut only says the same line more shortly.
- 279 small breaks were made in the old code that 24 of the 37 changed test files reach, and the old and the shortened file were run side by side against
  each. 108 were noticed by both or by a file that stays, 151 by neither, one by the shortened file alone, and 19 by the old file alone: these stand in code
  that goes with this step. The other 13 test files were read, not compared.
- Styles: for eleven made-up pages with the classes as the product writes them, in 19 window sizes and settings (eight widths, mouse and touch, less motion,
  print), at rest, under a pointer, in focus and pressed, 837,401 values were worked out from the sheets of before and after. 548 differ: they name a start
  value, or stand on something that is hidden, stands in the flow or cannot take the focus. This is reckoning, not a drawing: it says nothing of a class that
  is not on those pages; for those the search for the class stands. The pages were drawn as well, on
  GitHub's machines: 1,117 pages as the browser cases leave them, each laid out with the style sheets of `0e673c0af27` (master of 28 December) and again with those of today's
  master, this request and two small changes of a later one, at its own size, in four window sizes, twice for print and with forced colours. In all 8,920 drawings the places of 3,171,927 elements and
  lines are the same, and so are the pictures, dot by dot. (Moved by three dots on purpose, 57 of 58 pages were called different; the 58th is all but empty.)
  The pointer, the focus and the press don't show in a drawing: there every value was read. 284 selectors go from the built site, those of the landed requests among them. 79 of them name something on one of
  these pages, and 25 give something another value there. Nobody can see that: they are names of sizes and colours that nothing reads any more (one colour is still read, by two rules that name the same colour themselves),
  places in a grid for boxes that are no grid, a distance for a box that stands in the flow, a page break on the screen (on paper another rule gives the same), parts that are hidden, and the focus ring of two lines in the
  plan's menu that cannot take the focus; the links and buttons in that menu keep the ring, from the one general rule. One selector is new: the cream button's hover no longer names the button's waiting form, which goes; no other
  rule for a background reaches that button. The other 205 selectors name nothing on any of these pages.
- What crosses from the server or is stored: the answer of a compile is read as the server has sent it since 12 November 2026; the kind of entry in the action
  log that goes is asked for by no reader, and saved entries of that kind are read as before. None of the stores touched here keeps its values in the browser
  under a form that changes.

### Test cases

1,217 before and 1,136 after in the 43 test files that change, by the runner's own count: 86 went and five came. Two of the files go whole: the one of the toolbar that no longer
exists and the second one of the device store.

### Checked

On GitHub's machines, on one tree with every finished step of the clear-up, the first five of these commits among them:

- `scripts/check.sh`: the lint of what changed, the types, and the web tests that the changes touch: 875 files, 19,487 cases pass, 32 skip themselves there.
- The lint and the types of every package, the whole suite of the shared types (4,631 cases) and the browser cases: 434 pass, 54 skip themselves there.
- The last five commits came after that run. Their six test files were run by themselves: 158 cases, all pass.
- Master was taken in once, because T-1080 and T-1153 change four of these files too: the hallkeeper's status line, the floor plan on the hallkeeper's sheet, the sign
  of work and the styles of a page that is arriving. The two changes meet in no line, and nothing was joined by hand. The 24 test files around the four were run on the
  joined code: 663 cases, all pass.
- Everything runs again in the pull request's own CI.

It lands as one commit; going back is a plain revert of that one.

## The last small findings of the web app: what nothing uses, in all its folders

- Source: 117 findings that the parts before had left: small, spread over components, pages, stores, styles, helpers and the walkthrough. The site looks and works
  the same. No migration, no setting.

### What went: 568 lines net, in 58 files

682 lines go and 114 come back. With the commit that travels with T-1138 it is 793 net in 102 files.

**First commit, 9 lines net.** One type with two names, and banners in a test. The program is the same.

**Second commit, 279 lines net.** Code that nothing in the product calls, with the cases that only called it: the sound of the empty hall, whose page went with
T-1137; steps of three stores that only tests took; builders for four kinds of piece that the drawing page's catalogue does not offer; two functions of one line, names
handed on for a test, and three guards against what every caller has ruled out.

**Third commit, 134 lines net.** What runs is a little different, what anybody sees is not: values that nobody reads, eight rows of the list of graphics cards that
a later row or the last line answers the same, a second sort of a sorted list, and small functions written where they are used.

**Fourth commit, 146 lines net. Styles, with the tests that held their values.** Nineteen names of colours, times and sizes that nothing reads, and the focus halo,
which was `none` wherever it was set; five classes of the lens panel that no source writes; times for less motion under the site's own rule, which is important and names
every element; two settings of the planner's cards with one value and one reader.

**Not in this request: 225 lines net in 44 files.** 30 of them draw with three.js or belong to those that do. The project's rule asks for the check on a real graphics
card there, so they go up with the next change to the 3D code and are written down in its record.

### Left in, and why

Of the 117 findings 48 went whole and 8 in part, 16 had gone with the parts before, 3 wait for the real sky, 5 need lines written anew, and 37 stay:

- guards where something is handed over by a worker, a finger or a stored value, and the site's net for less motion;
- words for a screen reader and the hold of a finger, which only a person with the device can judge;
- cases that alone hold a rule: that the clock of the reveal adds up, that a colour of brass does not come back under a `var()`, that a package stays in its chunk;
- remarks that say where a number comes from, how the scan's axes turn into the room's, or why a thing stands where it stands;
- what would change a frame of the falling cloth, or a failure that a page shows;
- the page with every shared part, which is the reference for the look.

### How it was shown

- Each name was looked for in the whole repository: code, strings, tests, scripts, browser tests, workflows, living notes and the new planner's folder. Dated papers
  still name some.
- 93 small faults were put into the code that stays beside the cuts of this request and of the part that travels with T-1138, one at a time, and the test files beside it were run against each: 65 turned a test red.
  The other 28 were noticed by no case of those files, before the cut or after it. For two of them, in the scale of a piece, a case that reads the source from the disk still counts the calls.
- The list of graphics cards was asked about 638 names before and after: no difference.
- Styles: on pages built from the selectors of all 161 style sheets, in twelve states each. 34,544 elements with what stands before and after them, 414,354 readings of all their computed values. One thing differs: a photograph of the planner's cards that stood outside the planner's screen would now darken what lies under it, because out there the old name never had a value. The app draws these photographs in four places, all inside that screen; measured again on that markup (24 rounds, 1,164 readings), nothing differs. Mistakes put into the sheets on purpose were noticed, ten of ten and 24 of 24.
- Of the stores touched here only the list of the layouts already sent is kept in the browser: its key and its reader are as they were.

### Test cases

811 openings of cases before and 786 after in the test files that change, those of the second request among them. What goes asked only what goes, could
not fail, or is asked as strictly by a case that stays.

### Seen on the way, not changed here

- With less motion the rows of the furniture toolbox and the camera list still glide.
- The lab's preview of the studio light says "ready" when the light has failed to load.

### Checked

On GitHub's machines, on one tree with every finished step of the clear-up, these four commits among them:

- The whole suite of the web app: 24,589 cases in 1,258 files pass, 46 skip themselves there.
- `scripts/check.sh`: the lint of what changed, the types, and the tests that the changes touch.
- The lint and the types of every package, and the browser cases: 435 pass, 54 skip themselves there.
- Everything runs again in the pull request's own CI.

### Going back

This part went up in one request with part F of T-1132, tests of the API; the two have no file in common. The request lands as one commit, so a plain revert takes both back.
This part alone comes back by applying its four commits of the branch backwards, the newest first: `283c44cb1ff`, `8e6dabc8481`, `ba9a7949232`, `6206bf4b948`.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.
