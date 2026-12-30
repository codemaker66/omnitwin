# T-1109: page tests that only a quick machine passed

- Status: in review, in the pull request that adds this file. Tests, notes and one local tool: no product code, no migration.
- Impact: 4. Effort: a day. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find every flaky fault in CI's own data and mend its cause. On 26 and 27 December four
  tests that nobody had touched went red once each: `jobs-two-process-postgres.test.ts` in run 51994396763,
  `EventDayOpsPage.work-kept.test.tsx` and `floor-work-its-author.spec.ts` in two trial runs (52008564653, 52032671163), and
  `front-door-routes.test.tsx` on a PC with a busy disk. The first of them went red a second time that evening. On 29 December, with this
  change ready and waiting, one of the 197 below was red in a trial run of something else: `app-frame.test.tsx` had the new page's
  heading and not yet its title (52544361707). And in `GuardedPagePreload.test.tsx` a page was not on the screen within its one second
  (52586288897).

## What was wrong

**197 of the 25,396 page tests were green only because CI's machines are quick, and all for one reason.** React works in turns of five
milliseconds. It draws, does what comes after the drawing, and draws again; once five milliseconds are over it hands the machine back and
goes on a moment later. On a slow machine they are over after the first piece. A page test that had just found the words it waited for then
looked at, or pressed, a page that was half way through. At least nine times somebody had met this in one test and mended that one.

Smaller ones of the same family, each a test that trusted the machine to be quick:

- Two server suites waited until the database said that a job was dead, and then read at once whether the server had raised its alarm. The
  alarm comes over a line of its own, a moment later.
- Five page test files let a test's own second pay for the first reading of a page's code, which can take a busy disk a quarter of a minute.
- A page that has not come after two seconds asks its own address whether the line is alive. A test's first page can take that long. The
  tests' set-up forbade the question, so such a test would have failed with a request that it knew nothing of.
- A test had twenty seconds, the step that prepares it only ten.
- A test of the staff rota looked for a button that its own stand-in took away again with the next piece of React's work. A loop inside a test
  of the event details went on after its test, and pressed Close in a later one.
- A browser case sent a piece of kept work and left the page as soon as the made-up server had the request. The page had not heard the
  answer yet and still kept the work, so the next page sent it again under the same key, as it should; the case expected it once.
- What a page test looks for had one second to come, Testing Library's own limit. On a machine at half speed two whole pages needed more
  than that for themselves. And `GuardedPagePreload.test.tsx` reads the whole app anew for each of its 76 cases. At about the 35th, Node
  clears its memory once, and that case takes about two and a half times as long as the others: 1.17 seconds beside the rest of the page tests.
- The server's tests of a request that waits for a database connection set that wait short, two or three seconds. The ten connections that
  each case makes first fell under the same limit, so a busy machine was refused before the case had begun. And a health check in there, which
  answers within five seconds, had to make its first connection within them too.
- A browser case gave a panel five seconds to open, and it took 3.7 of them. The same panel has twenty to appear.

## What changed

- **In page tests React's turn ends when its work is done** (`packages/web/src/test/react-turns.ts`, called by the set-up of every test
  file). What a test sees no longer depends on how quick its machine is. After five seconds a turn ends all the same, so work without an
  end still runs into the test's own limit.
- **The tests that look between two pieces on purpose say so** (`turnsAsInABrowser`, also inside `onEachDrawing`). They prove, for
  example, that the keyboard's place is never lost for one drawing. With long turns most of them would have stayed green and proved nothing.
- The two server suites wait for the alarm itself, with a limit of its own.
- The five files read their pages' code before their first test.
- The set-up answers the page's question for its own address, as whatever serves the page would. Every other request is refused as before.
- A preparing step has the same twenty seconds as a test.
- `EventDayOpsPage.work-kept.test.tsx` waits until the words have gone: there the answer comes from the device's store, in its own time.
- The rota's second reading of its week never ends in that test, and the loop ends with its own.
- The browser case waits until the page says "Synced".
- **What a page test looks for has five seconds, as in a browser test** (`packages/web/src/test/page-waits.ts`, called by the same set-up).
  A wait ends as soon as the thing is there, so only a test that fails takes longer for it.
- The server's tests take their ten connections by the pool's own `connect`, past the limit, which then measures only what the case is about.
  Their health checks begin with a connection that is there.
- The review panel of a saved plan has the same twenty seconds to open in its browser test as to appear.
- The verify skill's `look.mjs` understands an address typed in Git Bash on Windows, which hands `/dashboard` over as a folder.

## Held by

`src/test/__tests__/react-turns.test.tsx`: with the set-up as it is nobody sees a page half way through, however slow the drawing; and a
test that asks for a browser's turns does. `page-waits.test.tsx`: an answer that comes after 1.2 seconds is still found.
`PageOpening.test.tsx`: the set-up answers the question for the page's own address.

## Checked

All on GitHub's own machines, 26 and 27 December 2026. Every fault was seen red before its mend and green after it.

- **The search** (run 52021571351): every page test, with React's turn cut after one piece of its work and the next one 40 ms later. 197 were
  red both times, in 56 files; every one is green on a machine left as it is.
- **The cure, under the same cut** (runs 52028505906, 52028532493, 52028555772, 52030642854): 19 of the 25,398 red, against 189 in the
  same 56 files with the set-up of before. Seventeen ran out of a second of their own, because in this trial each of the many small steps
  that they ask for takes 40 ms. The other two are the rota's test and the one that the loop turned red, mended since.
- **A machine on which each piece of React's work takes six milliseconds longer** (the same runs, the same 56 files, three times each):
  with the set-up of before the same 32 were red every time. Now only the rota's was, mended since.
- **The tests that look between two pieces still find what they were written for** (the same runs): in 18 of the 21 tried, the fault put
  back turns them red. For the other three the trial had put its fault into the wrong file: with the right one two are red, and the third
  does not look between pieces.
- **Every piece of a page's code a second and a half late** (runs 52031077141, 52031223363, 52031888192, 52032409094): three tests red
  that are green otherwise, mended here.
- **The word that comes a second late** (run 52010771308): with every alarm held back a second both server suites are green, and red as
  they were before; a staff page that needs eleven seconds to prepare is green, and red with ten.
- **A machine with half its speed** (runs 52034127632, 52034145566, 52034764210, 52035538897, 52036097159, 52036117083, 52036376298,
  52043975878): beside every page test a second program kept each core busy. All 25,353 were green, and every wait that Testing Library makes
  was written down. Two of them needed more than the one second that they had; now they have five. Vitest's own waits have room at that speed
  in the web app (run 52042622797), and on the server everywhere but in the file about the connections.
- **Every connection of the server's tests 3.5 seconds late** (run 52133786044): of the 120 runs of that file's cases 40 were red as it was,
  none as it is. With 5.5 seconds, longer than a health check waits, none (run 52139834255).
- **Eight programs without a pause beside those tests on four cores**: 4 of 360 were red, all of them health checks (run 52134555402); with
  the connection made first none of 240 (run 52142167356).
- **Every wait of the 488 browser cases, as CI runs them** (runs 52044511483, 52045062077, 52045262699, 52045458474, 52045822669,
  52045837265, 52046102027, 52046295656): besides the panel above none used half of its limit, but for two that watch something take long on
  purpose.
- **The browser case that left its page too soon** (run 52039972374): with the made-up server's answer held back it is red as it was, green
  as it is.
- **The one long case of `GuardedPagePreload.test.tsx`** (run 52592582926, seven rounds with Node's own word on its memory): each time it is
  the case in which the 600 to 730 MB that the file has gathered are cleared. It took 0.45 to 0.53 seconds with the machine to itself, where
  the others take 0.2; 0.95 to 0.99 beside three busy programs; and 1.17 beside the other page tests, where it was red. With this change the
  same case took 1.06 and 1.22 seconds in two runs of every page test and was green (52449597127, 52584499727).
- **As it goes up:** lint and types (run 52146516308), the changed server suites against a throwaway PostgreSQL, 168 cases (run 52146676053),
  and the 36 browser cases of the changed files (run 52147416876). Joined with T-1080 and part 1 of T-1118: every page test of the web app,
  25,431 of them (runs 52169902098, 52170131458, 52171259003, 52172728849), and the browser cases that CI runs on its processors, as it runs
  them: 434 passed, and 54 skip themselves there, as they do on master (runs 52173070105, 52173526581, 52173814840, 52175087721, 52176009115,
  52176434687, 52176452513, 52177393069).

## Not known

- How a machine more than twice as slow as usual would do. Of 1,276 jobs that each ran half of the web tests on GitHub's machines the
  slowest took 1.7 times as long as the usual one.
- Seven waits in four files keep limits of their own of three and four seconds (`ClientDeposit.test.tsx`, `GuestListPage.portraits.test.tsx`,
  `DiaryBoardPage.test.tsx` and `WhenRibbon.test.tsx`). At half speed they took what they take at full speed: two and a half of four seconds
  for the first, which is the page's own timer, and at most 0.6 of a second for the others. They stay.
