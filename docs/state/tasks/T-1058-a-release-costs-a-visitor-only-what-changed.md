# T-1058: a release costs a returning visitor only what changed, and what nobody uses is gone

- Status: In review
- In the pull request that adds this file. The web app's build, the API's unused code, the notes. No database change.
- Impact: 3. Effort: one day. Dependencies: none.
- Source: The owner asked on 24 December for the whole project to be read for what is broken, inconsistent, slow or no longer
  needed. This part is what is no longer needed, the size of what a page sends, and notes that say what is no longer so.
  T-1007 had taken out what the web app itself does not use; this does not repeat it.

## What has changed

**What a page sends.**

- A script is kept by a browser for a year, under a name made from its contents. The error reporter's build step wrote the
  release's commit into every script, so every release gave all of them new names and a returning visitor downloaded the
  whole app again. The page names the release now (`<meta name="venviewer-release">`) and no script does. Error reports still
  carry it, read from the page.
- Vercel hands each build its commit, message, author and address under the app's own prefix, and the sign-in library takes
  the settings whole, so its file, the planner's and the dashboard's still changed every time. Those settings go into no
  script now (`settingsThatNameARelease`).
- What the first script shares with the pages has a file of its own (`app-shared`), and so has the schema library (`zod`).
  Before, every page imported the first script, which names every page's file: one changed word on one desk renamed them all.
- The error reporter marks each script, so that a report finds its source map. It makes the mark from the script's code while
  the names of the other scripts are still stand-ins that the bundler counts up, so one page more in a release gave every
  script that names another a new mark, and with it a new name. The mark is made again from the script's own code and from
  what each script holds (`steady-marks-plugin.ts`). No two scripts can share one, which would send a report to the wrong
  source map; and neither the folder of the build nor a package installed beside another moves it. It is made after the
  bundler has named the styles that a script opens by address, because until then the script holds their path on the machine
  that builds.
- The shared file has all the styles of the page as it opens, as one style sheet and in the order they had. A browser draws
  nothing until every style sheet in the page's head is here: with some of them left beside the first script there were two
  to wait for, and on a phone at 9 Mbit/s the first words came 0.04 s later (16 visits to each of four pages, taken
  together). With one, each page itself stands as early as it did, on a weak line too (1.6 Mbit/s, 11 visits each). Its first
  words, the ones that say it is opening, still came up to 0.06 s later at 9 Mbit/s, on About and on signing in, and 0.2 s
  later on the weak line, on the front page and About. Visits to one page differ by more than that among themselves.
- The price: the shared script and the shared style sheet are made of 46 modules of our own and the nine styles of the page as
  it opens. A release that changes one of them gives nearly every page's file a new name; the libraries keep theirs. Of the
  556 releases from 1 November to 31 December 300 changed code of the pages, and 43 of those one of these files (comments and
  types left out of the count). Somebody back after one, T-1078 being the next, downloads 76 KiB on the front page, 776 on
  the planner, 389 on the dashboard and 113 on the hallkeeper's sheet. After any release before this change it is more.
- `new-page.css` says `position: fixed` no longer. It never held: `.vv-sr-only` comes later in the same sheet and says
  `absolute`, on the live site too.
- The performance profiler comes only with `?profiler=1`, or in development.
- The dashboard no longer brings the asset registry for one list of four words (`runtime-package-status.ts`).

**What is gone.**

- API: the older check beside the gate over a layout that may no longer be changed, the seeds of managed email templates,
  and thirteen functions nothing calls.
- Six pictures left in the repository's root, the first set of setup pictures (replaced in November) and two older sets of
  furniture pictures (replaced in October): 90 files that no page shows. The browser logs beside them went with T-1131.

**What the notes say.** The runbook, the production playbook, the READMEs, the release checklist, the deploy flow and the
settings templates were checked against the code and the live site. Where they tell somebody how to go back to an older
release, they now send the reader to the rules first, and say how far the API's Redeploy reaches: back to the newest
database change and no further. The runbook had left out one of the three sign-in events
the server needs: without `user.deleted`, someone removed at the sign-in service keeps their role here.
`settings-templates.test.ts` starts the API's settings from its production template, so a template it would not start with fails a test.

**One page test waits for the page's last file.** `first-drawing.test.tsx` opens the app once in each case, with stand-ins for its
pages, its fault reports and its push worker. The profiler comes behind the page now, so its files were still on their way when the
next case put its stand-ins in place. The test runner then lays the same stand-ins twice, and takes them away before it lays them the
second time. Whoever asks in that moment gets the real file: in 36 of 120 goes of this test the app opened its real pages, and in none of
120 since each case waits for those files (30 December, run 52815082522). Before this change the profiler came with the page and it never
happened (run 52815133978), nor does it in the seven other page tests that put stand-ins in place while they run.

**Two browser cases wait for the answer to their last press** (`e2e/keyboard-focus-performance.spec.ts`), as the case between them
does. Each goes through a page with the keyboard and then asks whether the next second of drawing is smooth. The last press of both sends
something, and nobody waited for the answer, so the page's own work on it fell into that second. With nothing wrong, the event day's on a
phone was red in 3 of 180 goes (30 December, runs 52830771569 and 52831557939), and a day later it turned master's own run red
(52869790754, its first go). Since it waits, none of 160 was red (run 52839008646): a slow frame came in that second in 7 of them and never
two together, where it had been in 59 of 90. The proposal's reply was never red: a slow frame in 1 of 110 goes before, in none of 110 since
(run 52841370326). This has nothing to do with the rest of the change; it came along because this is the next to land.

**One browser case waits for the plan it decides on** (`e2e/reviews-desk.spec.ts`). The reviews desk lets nobody decide on a layout
before its plan has been read, and the plan is an answer of its own. The case went on with the keyboard as soon as the decision could be
seen, whether it could be pressed or not. On 31 December the plan came a moment after the next key, which landed on Withdraw, and the
first go of master's own run was red (52936166226). With the plan held back for a second and a half the case as it was fails every time,
at the first layout and at the third; as it is now it passes.

**Eight browser cases wait for what the page shows.** On 31 December all 435 were played twice with every made-up answer of the server
0, 150, 300 or 600 ms late, the second time in the opposite order, so that nearly every two answers came both ways round (runs 52941685764
to 52945838190). Ten failed. One was the reviews desk's, told above. One shows a small fault of the page itself and stays as it is: on a
phone the bell, pressed before the notifications have come, leaves the first of them below the menu's edge. The other eight looked too
early or for too short a time. No red run since 3 December, where the logs that were read begin, came from one of these eight looks: the
event day's on a phone was red on 30 December for its frames, which is told above.

- `day-board`, the day's sheets: a button's place was measured while the day above it was still being read.
- `hallkeeper`, the PDF: the mark of the work was looked for on the whole page, where another part can still be loading.
- `keyboard-focus-performance`, the event day on a phone: three presses went out together. The page says one answer at a time, so an
  earlier one that comes late takes the place of the last.
- `planner-chrome-v2-clear`: it asked whether the Grand Hall's welcome had gone before it had come.
- `planner-held-notes`: the server had the save, the page had not heard so, and so made no second one.
- `proposals-desk`: a list was opened in the form that the save was about to replace.
- `public-config-flow`: it gave the welcome 5 s, where the arrival's curtain alone may stand for 16.
- `trades-hall-visual`: it asked once whether an answer had come.

Each was made to fail with answers held back, and passed with the same ones held back afterwards. On GitHub's machines, as CI plays them,
the built app without a second try: `hallkeeper`, `keyboard-focus-performance`, `planner-held-notes` and `trades-hall-visual` failed
3 times of 3 in the second order (runs 52959730638, 52959897667 and 52960028952), and `public-config-flow` 6 of 6 with the room 8 s late
(run 52963372466). On a PC: `planner-chrome-v2-clear` 2 of 2 with the room 3 s late and the hall's pictures lost after 6 s, `day-board`
1 of 2 and `proposals-desk` 1 of 3. These two lose only where one answer overtakes another: with every read late by the same 300 to
1200 ms neither failed in 24 goes. As they are, none of the eight failed in 102 goes on GitHub's machines, with nothing late and in both
orders. One condition is left: where every picture of the hall is lost after 6 s, which no run of CI does, the welcome stands for more
than a minute on GitHub's machines, and `planner-chrome-v2-clear` fails there still, now because it waits a minute at most.

**One page test takes its page down now.** `GrandHallRoom.test.tsx` ended while the code of its page was still on its way,
the last of the page tests that did (T-1080's record, "A page that has been left"). A change of it owes the graphics card's
check, as this one does, so it waited for it.

## Checked

Compressed as the live host sends it, on real builds of the site as it was on 26 December (2398b3c1e) with Vercel's settings
imitated, worked out from the built files:

| Page | Back after a release that changed no web code | After one that changed one desk | First visit |
|---|---|---|---|
| Front page | 175 KiB, now 0 | 175, now 14 KiB | 194, now 188 KiB |
| Planner | 1,332 KiB, now 0 | 1,332, now 14 KiB | 1,341, now 1,340 KiB |
| Staff dashboard | 533 KiB, now 0 | 533, now 213 KiB | 575, now 559 KiB |
| Hallkeeper's sheet | 224 KiB, now 0 | 224, now 14 KiB | 241, now 234 KiB |

- Chromium, its cache kept, then went back to three of the pages after a release that changed no web code, and the server
  counted the scripts and styles it sent, with those that a page fetches ahead: the front page 217 KiB, the planner 1,332 and
  the sign-in page 186, and now nothing.
- One line changed on one desk of the dashboard, and released: somebody back on the dashboard downloaded 86 files, 533 KiB,
  and now downloads 2 files, 213 KiB (the first script and the dashboard's own). Back on the front page it was 21 files,
  175 KiB; on the planner 100 files, 1,332 KiB; on the hallkeeper's sheet 51 files, 224 KiB. On each it is now 1 file, 14 KiB.
  In the whole app 223 of 281 files got new names, and now 2 of 290 do.
- Two real versions of 24 December that followed each other, 6c20f24c0 and 691f1569b (the public enquiry form laid out anew), each built as it
  was and with this change's settings: 202 of 258 files had new names, 2,221 KiB, and now 25 of 265 have, 670 KiB. With no
  marks at all it would be the same 25 files. Somebody back downloads:

  | Page | Before | Now |
  |---|---|---|
  | Front page | 175 KiB | 36 KiB |
  | Planner | 1,322 KiB | 457 KiB |
  | Staff dashboard | 505 KiB | 11 KiB |
  | Hallkeeper's sheet | 206 KiB | 11 KiB |

- 93 of the 220 releases between 10 and 24 December changed no web or shared code. One of that kind was watched live as it went
  out, on 25 December (551dfad2d, the API alone): 107 of the 114 files that the front page names had new names all the same. For
  about four seconds at the switch the host answered "not found" for ten of the new ones, and the old ones were gone at once,
  also for a page that was already open. A name that stays is there before, during and after.
- The site that CI's own test builds is given all of the host's settings, and two releases that differ in nothing else give
  every file, styles and source maps too, the name it had.
- `shared-chunk.test.ts` builds a small site twice with the real bundler and the real reporter and compares the files' names;
  `hud-chunk-isolation.test.ts` checks the site CI built. The old faults were put back, one at a time, and each turned its
  test red.
- The front page, the planner and the sign-in page look the same as before, on a phone and a desktop. The signed-in pages
  open from a built site (12 browser cases).
- `bash scripts/check.sh` passes in a fresh clone on the master of 26 December: lint, types and the tests of the API and the
  shared types that the change touches. The web app's own were more than its time allows, so they ran beside it in two halves:
  391 files, 9,268 tests passed and 23 skipped. The API's test files that need a database were skipped there; no query,
  migration or access rule is changed.
- Not checked: the live site, a real upload of source maps, a real sign-in, a real phone. After the release: the page names
  its commit, an error report carries it, and a second release leaves the names of the unchanged files as they were.

## Not in this change

- The dashboard still sends all its desks at once. Splitting them is the largest saving left there; it needs every desk
  looked at, because the desks' styles lean on the order in which they load.
- Two furniture experiments that only a development build can open are still sent with the planner: a parked draft uses them.
- No switch was removed. The one that is settled, the end date of the older proposal links (18 October), stands in a file
  that another task is changing.
- On 24 December about 14,400 lines of shared contracts and the whole provider lane of the reconstruction foundry were reached
  only by their own tests. They read as plans, so they were left for the owner. Part of both has gone since his answer of
  27 December, in requests of their own (T-1136, T-1145).
- Unused packages stay in `package.json` until somebody can run an install: `@clerk/fastify` in the API, and `@eslint/js` and
  `typescript-eslint` in the API and the shared types.
