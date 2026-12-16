# T-876: browser cases that run out of time on the slower hosted runners

- Status: done with the pull request that last edited this file, which corrects #617's warm-up (below). Before it, seven changes are merged: the catalogue-drag case (#605, #611), the enquiries and reviews desk cases (#606, #611), the staff desk's first load (#612), a process-signal case outside the browser suite (#610), the two fullest planner cases, now seven shorter ones (#614), and the planner's page loaded once before a browser shard's first case (#617, merged on 15 December 2026 as 0ce5c2c92). What was measured and set aside, what a planner case still waits for, and the two single failures not explained are below.
- Impact: 4. Effort: 2 days. Dependencies: none.
- Source: two runs of the default branch on 13 December 2026, 49150487623 and 49163514058, went red on `packages/web/e2e/editor.spec.ts`, "dragging catalogue furniture lifts a polished placement token". The browser release gate refuses a case that needed a retry, so each cost a full re-run before anything could deploy.

## Cause

- The case is not flaky by chance. In the logs of the last fifty runs it took 2.7 to 3.2 times as long as the plain planner cases beside it on every runner. Where those took about 7 seconds it took about 20. Where they took 11 to 12 seconds it took 30 to 32, which is its limit.
- Hosted runners are not all the same speed. Everything in the shard, the cases that draw no 3D included, takes about 1.6 times as long on the slower ones as on the quickest (the two move together, correlation 0.96 over 25 runs). About a third of the shard's recent jobs landed on a slower runner, and every retried case in them was on one.
- CI has no graphics card, so the planner is drawn in software. Measured on hosted runners with a probe on a branch that is not for merging: each frame holds the page for about half a second on the quickest runners and for 0.7 to 1.0 seconds on the slower ones, and nearly all of that time is spent in the browser's software renderer, not in the app's own code.
- Playwright sends mouse moves one at a time and waits for the page after each. With a piece in hand every move draws the room again, so the twelve interpolated moves of this case cost 6 to 9 seconds on the quickest runners and 11 to 19 on the slower ones. Taking the piece in hand costs 3 to 5 seconds more, and arriving in the planner about ten frames before that.
- A first retry is traced and a traced try is about six seconds slower, so a case that fails for time usually fails its first retry too.
- It is not the eight shards: the case took 30.1 seconds on a slower runner on 12 December under the old four. The planner did get dearer to open later that day, by about a sixth on every runner once the runner's speed is taken out, and that took a case that had been just inside its limit over it.

## What has changed

- #605: the drag case moves onto the canvas in two moves, not twelve. Nothing in it reads the path: it checks that the token lifts, names the piece, says where to drop it, and is gone once dropped. The second move lands over the canvas, so the piece is still carried across the floor before the drop.
- #606: the enquiries desk cases arrive through one step that opens the desk and waits for a row of its list, so their first check no longer measures how long the desk took to load.
- #611: the drag case, and the case beside it that also takes a row's place from the catalogue, open the catalogue through one step that waits for the panel's own animations to end. The catalogue slides in over 0.45 seconds, and a case that read the chair row's box as soon as the panel was visible could read it mid-slide and press where the row no longer was. The reviews desk cases get the enquiries desk's arrival step.
- #612: the development server transforms the staff desk's files as it starts, so the first desk case after a start does not wait for them.
- #610: `tools/credit-runner`'s case "takes one Ctrl-C to its process group as one press" had failed five times in CI since late November, on the one line that says the second signal arrived. Two SIGINTs that reach a process before it has handled either are delivered as one, and the test's stand-in parent could pass its own on before the launcher had taken the first. It now passes it on only once the launcher has said so.
- #614: in `e2e/editor-mobile-shell.spec.ts`, "desktop keeps keyboard shortcut hints" is three cases and "a signed-out visitor places and saves a table through touch" is four, cut at seams between their checks, with every check kept. A further case follows a visitor who asks for reduced motion through the arrival, which shows its still and no film, and on to a saved table.
- #615, under T-868: a browser case may set a key before the page's first script to refuse splats, and so open the planner as a product host does. It can only refuse; nothing can turn splats on where the app would not.
- #617: a browser shard loads the planner's page once before its first case, so that no case's own limit is spent on a freshly started development server. The page is the real planner, so its browser may be answered only by reads of the development server: requests to anything else, writes, anything under the API's address and sockets elsewhere are refused, the page is taken offline and left before the browser closes, and the warm-up fails if anything else was answered. Three cases with stand-in servers hold it to that. The reduced-motion visitor's case from #614 now refuses splats with #615's key, so the arrival it checks is the one a visitor to the product gets.
- The pull request that last edited this file corrects two things #617 said of its warm-up: that a request to another address is refused before it leaves, and that the setup fails if anything but the development server answered. Neither held for a read that the development server sends on elsewhere.
  - Playwright never asks a route about a redirect's later hop, so the hop left and arrived. And the check that should then have failed missed it about a third of the time. The browser holds each hop and also announces it, and the two can come in either order. When the hold comes first, Playwright 1.59.1 takes the hop for the first request started again and keeps the first request's address for it, which is the address the check read.
  - One of #617's stand-in cases expects that failure. It went red on its first try twice in CI (runs 49400233968, attempt 3, and 49671242832), and the release gate refuses a retried case.
  - No shard was affected. The development server's configuration and its four plugins of our own hold no redirect and no proxy, and none of the 48 shard warm-ups in the six runs read for this failed.
  - The warm-up's browser now reaches every address but the server's own, port included, through a proxy where nothing listens, so what a route is not asked about cannot leave either: a redirect's later hop, a worker's socket, a request with no frame of its own. The setup still fails if the server sends a read on elsewhere, and now takes that from the browser's own announcement, which always carries the hop's address. The stand-in page does all of this.
  - What stays: a redirect followed inside a worker is refused and not named, and what a route is not asked about can still reach the development server itself, which would matter only if the API were ever served through it.
- In none of these is a limit raised, a retry added or a check skipped.

## Checked

- On hosted runners of each speed we are given, the case as it stood and as it is now, by the list reporter's own times:

  | | Quickest runners | Slowest runners |
  |---|---|---|
  | Twelve moves, a first try | 19.7 to 21.6 s | 31.2 to 34.3 s, two of six over the limit |
  | Two moves, a first try | 13.6 to 15.0 s | 22.1 to 24.7 s, none of eight over |
  | Two moves, traced as a first retry is | 19.5 to 20.8 s | 28.6 to 31.3 s, one of eight over |

- So a first try now has five to eight seconds in hand on the slowest runners, where it had none. A retry is still not safe there, which is why the cases under Open and the cost of a frame matter more than this one change.
- With twelve moves and tracing on, the case passed nine times of nine on the quickest runners and failed nine of nine on the slower ones.

- The drag case's second fault showed only when frames were quick. Drawn through a faster software renderer, as a trial, the case pressed 350 pixels left of the chair row in 7 runs of 30 and no token lifted: the page's own record of each run shows the press landing on the scene outliner while the catalogue was still sliding. With the wait for the panel's animations, both catalogue cases passed 48 times of 48 under that renderer and 12 of 12 as CI draws, on four hosted runners, two of them of the slowest kind we are given.
- The reviews desk's first check, on a freshly started development server: 1.9 to 3.0 seconds on the quickest hosted runners and 4.0 on the slowest, of the five a check waits. It failed once in a whole-suite trial at 5.7 seconds and passed on its retry. With the arrival step the case passed 48 times of 48, each on a freshly started server, across twelve hosted runners.

- The split cases, each run eight times on the slowest hosted runners we are given, as the limit counts a case (its own steps and set-up, not the tidying after it):

  | Case | Counted against thirty seconds |
  |---|---|
  | desktop keeps keyboard shortcut hints | 19.6 to 21.4 s |
  | desktop shows a tool's hint on keyboard focus, and Escape takes it down before the selection | 19.2 to 22.0 s |
  | desktop keeps a tool's hint whole beside the scrolling panel of a narrow window | 17.1 to 19.1 s |
  | a signed-out visitor's catalogue keeps Close within reach on a small phone | 14.7 to 15.9 s |
  | a signed-out visitor places and saves a table through touch | 21.1 to 22.3 s |
  | the tap that opens the seats question does not answer it | 19.9 to 21.6 s |
  | a table set down after the seats question was cancelled is the only one saved | 21.6 to 23.4 s |
  | a visitor who asks for reduced motion is shown the arrival without its film, and places and saves a table | 18.8 to 19.5 s |

  All 320 runs across eight hosted runners passed. Before the split the two cases took 26 to 29 seconds on a slower runner.
- The staff desk's first load after a start, without and with #612: 4.0 seconds and 2.1 on the slowest runners, 1.9 to 3.0 and 0.9 to 1.0 on the quickest, over 32 starts. No later load is quicker, and the planner case before it is 0.2 to 0.3 seconds slower.
- The Ctrl-C case, with the two signals sent while the machine was kept busy: the second went missing in 18 runs of 120 before #610 and in none of 180 after.
- The first case after a cold start, without and with the warm-up, as its limit counts it: 25.7 to 27.3 seconds and 20.0 to 20.3 on the slowest hosted runner met, 23.6 to 25.2 and 18.6 to 22.0 on two slower ones, 16.1 to 19.6 and 12.6 to 16.4 on the quickest eleven; 216 runs over two trials, all passed. Its first navigation took 1.6 to 5.4 seconds without and 0.2 to 0.3 with. The cases after the first were unchanged. The warm-up took 5.7 to 9.2 seconds a start, outside every case's time, and a whole run of three cases was 3 seconds longer on average. Neither trial met a runner of the very slowest kind.
- In #617's own CI run the warm-up took 7.1 to 10.1 seconds on the eight shards and turned away only the planner's read of its API; no case was retried. The two shards that a planner case opened began with cases at 19.1 and 18.9 seconds, the second inside its warm range for the slowest runners (17.2 to 19.2). By the times of their other cases those two shards were on the slowest kind of runner or close to it; the shard's job prints no processor line, so that is read from the cases and not from the machine.
- The run #617 merged on, 49400233968 attempt 4, which has #613 in it: the warm-up took 7.1 to 10.1 seconds a shard and again turned away only the planner's read of its API; 401 cases ran and none was retried. The two shards that a planner case opened began with cases at 19.1 and 18.5 seconds, and the reduced-motion visitor's case took 17.0.
- How close the suite now comes to its limits: in four complete runs of #617's browser shards read case by case (49367842083, and 49400233968 attempts 1, 2 and 4; attempt 3, read from its log alone, had the one retry told of above), 1,603 cases in all, none was retried and none took more than 81 per cent of its own limit, by the reporter's times. The fullest was "planner cockpit controls update visible state" in `e2e/button-action-audit.spec.ts`, at 22.8 to 36.5 of its 45 seconds. The fullest with the default thirty was "a table set down after the seats question was cancelled is the only one saved", at 17.5 to 23.3.
- The redirected read, on six hosted runners, one browser at a time. Of 1,125 tries of #617's check whose order was written out, all 712 in which the hold came first were missed and all 413 in which the announcement did were caught; with an answer of ordinary size it missed 137 of 375. Stalling the test process or the whole runner for 0.7 seconds did not make it miss more, which set aside a first explanation by a slow runner.
- The same read and the warm-up as it is now: 600 of 600 caught, in both orders, and nothing arrived. With the awkward order made certain, by telling Playwright's own network manager of the hop only after its hold, #617's check missed 180 of 180 and the read arrived each time; the warm-up as it is now caught 180 of 180 and none arrived.
- The three stand-in cases, repeated on hosted runners: 719 of 720 at one worker, as a shard runs them, and 360 of 360 at eight. The redirect case alone then passed 4,200 of 4,200. The one failure is under Open. Of eleven faults planted in the warm-up, ten were noticed, the two that put its proxy rules in the wrong order or leave the server out of them among these; the eleventh takes away a second line that the file says no case can tell apart. Eighteen cold starts of the real development server were warmed as before.
- What the warm-up lets through, with stand-in servers on a hosted runner: a plain browser's read of the API, its write on open, its socket and its writes on leaving all arrived; through the warm-up nothing did, with the API on its own origin and with it under the development server. On a CI server the only thing it turned away was the planner's read of its API.
- A cold server on a slow disk: run once on a development machine, the planner's page took 73 seconds to load while the server bundled its dependencies, against 4 to 7 on hosted runners. The warm-up gives the load two minutes.
- The reduced-motion visitor's case on the path a product host takes, on two runners of the slowest kind, ten runs: 19.2 to 19.6 seconds with the key against 18.9 to 19.8 as it was; 0.3 to 1.0 seconds slower on the other kinds; sixty runs of sixty passed.

## What a planner case waits for, and whose it is

- CI has no graphics card and Chromium draws WebGL there through its own software renderer. On every hosted runner sampled it offers no extension for compiling shaders off the main thread, so a first compile holds the page.
- With every step timed, before #613 merged, the largest item in a Grand Hall case was its first click or tap after the canvas shows: 5 to 7 seconds on the quickest runners and 9 to 14 on the slowest. The planner's arrival lay over the first control for 4 to 5 seconds after the canvas showed (6 to 7 on slower runners), and one main-thread task of 1.9 to 3.2 seconds started as it lifted. A profile of that task puts about 0.6 seconds in reading back the shader programs' link status and about 0.25 in building the materials; the rest is the renderer's own.
- On the development server every Grand Hall case also goes through the splat welcome first, since splats are allowed there; its capture tiles are not in CI, it gives way, and the drawn hall then mounts and compiles on one frame.
- The arrival is T-866's. Side by side on hosted runners, on the path a product host takes, the change in its pull request #613, merged on 14 December 2026, reaches the first action 1.7 to 3.2 seconds sooner at desktop size and 0.8 to 1.6 sooner on a phone, on all six runners.
- The hall's first compile is T-875's. Its planned precompile uses the extension that CI's renderer does not have, so it will help visitors and not CI.
- About 157 browser cases open the planner, so whatever those two tasks still take off the arrival comes off each of them.

## Measured and set aside

Four changes that would move every case at once were measured on hosted runners and not made. Read these before proposing one of them again.

- The built app in place of the development server: 154 cases fail outright, since they lean on what only the development server gives.
- A faster software renderer: the desktop-sized planner cases run two to three times quicker and at least one phone-sized case about twice as slow, so it would move the cases at the limit, not remove them. It also showed the drag case's second fault, above.
- Reduced motion for the whole suite: 120 runs passed and a case is 0.7 to 3.4 seconds shorter (8 to 17 per cent), because the arrival is shorter by about 0.7 seconds; the task at the lift is unchanged. The suite stays on full motion, which is what most visitors get, and one case covers the reduced-motion arrival.
- The path a product host takes, with splats refused, as the suite's default: not quicker. "desktop keeps keyboard shortcut hints", before it was split, went from 18.2 to 18.5 seconds to 22.3 to 22.9 on the quickest runners and from 25.0 to 29.8 with one timeout on the slowest; phone cases were 1 to 1.5 seconds slower; 205 cases of one kind of runner took 15.0 minutes against 15.2; and 24 cases need splats and fail without them. It is recorded under T-868 as a matter of faithfulness, not speed.

## Open

- `e2e/warm-the-server.spec.ts`, the case with the redirected read, failed once in 360 runs in rotation with the two others: the warm-up did fail, as the case expects, but with another message, and the run did not keep its words. It did not come back in 4,200 runs of the case alone. It is being looked for with every message kept.
- `e2e/editor.spec.ts`, "right-clicking the planner creates a camera POV reference", needed a retry once on a slower runner and passed 42 times of 42 in the probe. It right-clicks once, a quarter of a second after the tool pill shows. Its cause is not found.
- `e2e/planner-touch-arbiter.spec.ts`, "a tap places a poseur after a one-finger swipe", set its table down 6.5 metres from the tapped point once, in a whole-suite trial under the faster renderer. With the camera's whole pose recorded through 40 more runs it never moved between the aim and the tap, and the table landed 0.28 metres from the aim each time. Not reproduced; to be looked at again only if it happens in CI's own runs.
- An observed limit in a unit test, not in the browser suite: `src/__tests__/playwright-config.test.ts` loads the Playwright configuration in one helper process with a deadline of fifteen seconds. On a development machine with a cold, slow disk and other work running, that helper missed its deadline twice before it passed. Timed by itself, its first load of the configuration took 6.3 seconds on cold files and 1.3 after, and each further scenario about 5 milliseconds. It passed in every CI run of #617. It is noted here in case it is ever seen there.
- With every step of the whole suite timed, the only first check at real risk on its default five-second wait was the staff desk's first load, which #612 halves. A retry of a traced planner case is still not safe on the slowest runners, so a case that fails for time there usually fails again.
