# T-868: faster CI and the rule edits that go with it

- Status: the three parts are done. The release review's follow-ups on the second and third parts are below, and what stays open is at the end.
- Impact: 4. Effort: 3 days. Dependencies: none.
- Source: the founder's request of 10 December 2026 to find why a requested change takes hours, and his choice of the CI and rule fixes from the measurement. On 12 December 2026 he asked for the second part: the review's follow-ups and a shorter full run.

## What shipped

- #574, merged 11 December 2026 as ebf628e9e. The required Test check runs as four parallel jobs, and a job named Test passes only when all four did. A pull request that changes nothing but the record files skips every other job. Its own run took 17.4 minutes; the 166 pull-request runs of the week before took a median of 32.8.
- #577, merged 11 December 2026 as 6d823731c. A quick or local-only change stays local. Small changes take a short path. Each task keeps one record file. Routine work runs at high effort.
- #579, merged 11 December 2026 as e96a81e2b. This file: the first pull request of records alone.
- #583, merged 13 December 2026 as 5d08bb04f. The API's Vitest runs in four shards and the browser cases in eight shards sized by measured time, each set behind a check that its shards together ran every required test exactly once. A full run by itself took 8.7 to 10.9 minutes, against 17.6 before it.
- #596, merged 13 December 2026 as 37fe64f91. A pull request that changes only the web app skips the API's jobs, and one that changes only the API skips the web app's tests, the browser shards, the GPU scope job and the browser release gate. Every other change but a records-only one, and every push, runs in full.
- #603, merged 13 December 2026 as 73ffd997c. The release review's follow-ups on the third part: the two searches that keep the paths honest find more of what their own text said they found, and are held to the tracked tree and to their own lists.

## The second part: the review's follow-ups and a shorter full run (#583)

Where the time went, measured on master's run 48903715857 (17.6 minutes):

- The API's Vitest was one job of 17.4 minutes. Its 458 test files ran one after another, and their tests took four and a half minutes of that; the rest was the start of each file.
- The four browser shards took 5.4, 13.1, 14.6 and 10.2 minutes, and the release gate another minute after the slowest. Playwright cuts the cases into shards by count, and the slow cases sit together.

What the pull request changed:

- The API's Vitest runs in four shards, each a job with its own PostgreSQL service. Each shard checks the required PostgreSQL suites in its own report, and a new job requires every one of them to have run every test in exactly one shard.
- The browser cases run in eight shards. Each is given a share of the cases, chosen from measured times so that no shard holds far more than the rest. The browser release gate still requires every case that needs no GPU from the shards, each once.
- The browser shards start once the gate tooling has passed, and the dependency audit no longer installs packages it does not read. A full run by itself then uses every hosted runner that may run at once.
- The release review's follow-ups on #574: the records-only path is taken only for a pull request into the default branch; a tooling test fails on a line of code or config outside `docs/` that could be a check reading the record files and has not been looked at; and the comments it asked to be reworded are reworded.

## The release review's follow-ups on the second part

- The search for anything able to read the record files also finds relative paths to `docs`, brace and star globs, and markdown chosen by a quoted ending or a pattern. The five lines it newly finds are listed with the reason each is harmless.
- A line that starts with `#` is passed over as a comment in JavaScript or TypeScript only when it starts `#!` or `# `, or is a bare `#`, so a private field is searched.
- The step-condition test also sees a quoted `if` key and refuses a step written on one line in braces. An API test shard's upload fails when it has no files.
- Workflow comments that said more than the workflow does are corrected.

## The third part: a web-only or an API-only pull request skips the other side's jobs

The founder chose fast paths for web-only and API-only changes (12 December 2026).

What it does:

- A pull request into the default branch that leaves `.github` alone and changes only plain files of `packages/web/` skips the API's jobs: the database gates, the four API shards, the check across them and the API image.
- One that changes only plain files of `packages/api/` skips the web app's two test shards, the eight browser shards, the GPU scope job and the browser release gate.
- Lint, typecheck, build, the audit, the smaller packages' tests, the gate tooling and the survey tools run on both. A push is always run in full, and so is every other change.
- `.github/scripts/package-scope.mjs` holds the rule. It names in `LEFT_IN_FULL_SCOPE` every file or folder that a skipped job reads in the other package, and a change to one of them runs every job. So does a git attributes file in either package, or a second manifest at the top of one.
- For an API-only change the scope job runs the committed-source policy in the release gate's place, the rule refuses the path when the GPU scope rule asks for a GPU run, and `Test` now needs the gate tooling job.
- The six required check names are unchanged.

Measured, in runner time (the sum of every job's running time):

| Run | Jobs that ran | Runner time |
|---|---|---|
| Full: 49003534701, 49007290488, 49029792188 | 28 | 108.5, 116.1 and 116.8 minutes |
| Web only: 49036162579 | 21 | 78.4 minutes |
| API only: 49036287969 | 16 | 42.6 minutes (the run ended in 7.5 minutes) |
| Web only, on the final change joined to the second part's follow-ups: 49051903722 | 21 | 84.1 minutes |
| API only, on the same: 49051906611 | 16 | 40.9 minutes (the run ended in 8.0 minutes) |
| Records only: 49036174211 | 2 | 0.5 minutes |

In the three full runs the API-side jobs took 25 to 28 minutes of runner time (23 to 24 percent) and the web-side jobs 64 to 71 (59 to 61 percent). A full run is no shorter than before: the browser path still sets its length.

Checked:

- **What the skipped jobs read.** In full run 49029792188 (#587, closed without merging) each of the seventeen skipped jobs that open the packages' files ran beside a kernel watcher on every folder of the other package. The two skipped jobs that were not watched open no package file: the check across the API shards checks out `.github/scripts` alone, and the GPU scope job compares git objects, whose answer the package rule asks itself. The API-side jobs opened nothing under `packages/web` but `package.json` and the eight files of `public/splats/reception/`. The web-side jobs opened nothing under `packages/api` but `package.json`, the nine files of `emails/`, `src/services/email-templates.tsx`, `src/services/hallkeeper-pdf-v2.ts`, `src/services/layout-planning-policy.ts`, `src/routes/public-configs.ts` and `src/__tests__/fixtures/served-wedding-sheet.json`; the browser shards and the release gate opened only `package.json`. Those are the paths in `LEFT_IN_FULL_SCOPE`. A watcher does not see a check of whether a path exists.
- **The search that keeps it true.** A tooling test searches both packages and the `Dockerfile` for a line that could be one package reading the other, and fails on one that is not listed in `.github/scripts/package-scope.known-reads.json`. It finds 25 lines in 14 files, and it holds every kept-out name to the tracked tree. Between 12 October and 12 December 2026, 1,834 commits on master touched the two packages or the `Dockerfile`; four added a line the search finds, three of them the cross-reads it exists to catch.
- **The paths, live.** Four pull requests against throwaway bases that stand in for the default branch (#588 to #591, closed without merging). The last, the scope-failure proof, used a base of its own, which also adds a step that fails after the scope job has decided. Web only: the seven API-side jobs skipped, `Test` and the release gate passed, `API Native Image` skipped and the other five required checks succeeded. API only: the twelve web-side jobs skipped, `Test` passed, `Browser release gate` skipped and the other five required checks succeeded. Records only: unchanged. A scope job that decided "web only" and then failed (run 49036624341): every job that needs it was skipped, `Test` failed and the release gate ran and refused.
- **The paths again, after both reviews.** The web-only and API-only proofs ran once more on the final change joined to the second part's follow-ups (#593 and #594, closed without merging). Each took its path with the same skips and the same six required checks. The gate tooling job ran on the hosted runner's git 2.56.1: 394 of 394 gate tests and 82 of 82 scope tests, none skipped.
- **Planted faults.** 111, each noticed by a tooling test, run on the tree of this pull request. 36 in the workflow's wiring (a skip tied to the wrong answer or to none, a job skipped on the wrong side, `Test` without the tooling job, a tooling command narrowed), 17 in `Test`'s verdict, 43 in the rule, the list, the `Dockerfile` check and the search, and 15 planted in the tracked tree itself (a new cross-read in each form, a listed line that has gone, a kept-out path misspelt, an attributes file that hides a reader).
- **Review.** An independent adversarial review of the first version found no blocker and nothing major: no way for an untested change to read as passed, and the kept-out files confirmed by a search of its own. Its four minor points and four nits, all about keeping the boundary true later, were fixed. Its check of the fixes found two minor slips in the fixes themselves and four nits, which were fixed too.

Limits:

- The search cannot find a walk that names nothing, or a path put together from parts it does not know. Review holds those.
- Lint, typecheck and build still run whole on both paths.
- The proof runs used bases that differ from the workflow in three lines (each names itself as the default branch, accepts pull requests into itself, and one test line follows). The base of the scope-failure proof (#591) differs in more: it also adds the step that fails after deciding, and the test line that allows for it.

## The release review's follow-ups on the third part

- The search for anything able to read the record files no longer lists what may follow `docs` or `docs/`: it finds everything there but a plain path name. So it also finds a glob or a shell word below `docs/state`, `docs/` in a pattern with its slash escaped or anchored, a path ended by a bracket or a semicolon, and markdown picked out by a pattern with a group of endings. The three lines it newly finds are listed with the reason each is harmless. An ending compared without its dot stays outside the search, and its text says so.
- The test that lists every step-level condition counts every line whose first key is `if`, however it is dashed. It refuses nine YAML forms in which a key could stand where that test does not look, among them a bare dash with its mapping on the next line, an alias, an anchor and a key spelled with an escape.
- The search for one package reading the other finds git named as a program wherever it stands as a word of a command, quoted or not, or ends a path; a glob or a pattern under the packages folder, or one that climbs, written with a bracket, a question mark or an extended glob, also after the first letters of a name; and a climb to the other package whatever follows it but more of a name. Two lines of the tree are newly found, the same message in two capture scripts that no job runs, and both are listed. Git started under another name (a variable, a library that wraps it) is still not found: review holds that, with a walk that names nothing and a path put together from parts.
- What that search reads is held to the tracked tree: every tracked text file under the two packages and the `Dockerfile`, markdown alone left out. The search calls git in one place, for its lines and for the names of the files it reads, and the two calls differ by one flag. A folder or a kind of file left out of its roots or of that call, or a limit on depth, fails a test; before, every test still passed. A narrowing written for the lines alone, or a limit on how many lines of a file are answered, would not fail it.
- A listed line is tied to what its file is said to read. A path of the other package that a listed line climbs to, or holds as a quoted string by itself, must be among the file's reads, whatever reason the file gives. In a file that names reads, any path spelt out under the other package must be among them too, and every read must be named by one of its lines. A path that a line joins to `import.meta.dirname`, or makes a URL of `import.meta.url` and of nothing more, is taken to be read from its own file's folder, so a read of the web app's own `api` folder can still be listed with its reason; there the line is taken at its word that `resolve` and `join` are `node:path`'s. A path held any other way in a file that names no reads (in a sentence, unquoted, inside a longer string) is left to its reason, and a quoted path that is only data cannot be listed with a reason at all: the README says what to write instead. For the tie, the API script that reads the reception room's splat files writes their folder as one path; it resolves to the same folder.
- The checks of the list of looked-at lines stand in one function, which is tried on a list that is wrong in each way it knows.
- The `Dockerfile` check holds every copy taken from another source to a stage of the file, and a test holds the workflows to one plain `docker build` of the image, from the root of the checkout and its Dockerfile, with no build context of another name, which could stand in for a stage. An API-only decision carries the GPU scope rule's answer into the scope job's log.

## The release review's points on #603

- The search for anything able to read the record files also finds a glob or a pattern that starts with the first letters of a name below `docs/`, and markdown picked out by a pattern that ends the name at a word boundary or before a group. No line of the tree outside the rule's own files is newly found. Two things stay outside it and are said so in its text: `docs` among the alternatives of a group or a brace list, and the first letters of a name written as a plain string.
- A found line passes only a listed line with exactly its words: a fixture now holds a line that has a listed line's words and more, and it must be new.
- The test that lists every step-level condition no longer names the ways a key can hide. It says what a plain line of the workflow is (a comment, a plain key with its value, a list item, an empty mapping, or anything inside a block of text) and refuses every other line, so combinations of tags, anchors, question-mark keys, braces and quoted spellings are refused without being listed.
- A listed line is held to its file's reads also where it names the other package by a glob. A glob or a format hole where a package's name would stand, at the end of a climb to the packages folder or straight after `packages/`, names the whole of the other package, so such a line cannot be listed with a reason alone. One that cannot be the other package names nothing: its first letters or its ending are another name's, or it is a question mark that opens a query. A hole in an address written from the root, as a route's is, is held only where its file already names reads. A climb to the other package by its name is followed through `./`, and back out of the package to a glob. A regular expression over the packages names nothing there, which stays a stated limit.
- The search for one package reading the other also finds git directly after an equals sign, `git.cmd`, a format hole where a name would stand, an extended glob that opens with a bracket after a climb, and `./` on the way to a name or a glob. No line of the tree is newly found. Two things stay outside it on purpose: a dollar sign after a climb, which would find a line of bundled code that reads nothing, and git inside the name of a container image, which is not git on the runner.

## Checked

- A failed scope job fails Test and the browser release gate: #576 (closed without merging), run 48643507232.
- The release review of #574 found no blocker. It tried 33 adversarial commits and 13 planted faults against the fast path, and each failed closed.
- #574's own run: 48642458705.
- The second part's first run, 48988061450, was green in 13.6 minutes against 17.6. Another pull request's run was in flight, and five of the eight browser shards waited one to three minutes for a runner.
  - The four API shards took 3.7 to 4.6 minutes and the check across them 9 seconds, where the single job took 17.4 minutes. The check across them reported all 95 required suites, each in one shard (20, 23, 23 and 29).
  - The browser release gate passed on 445 cases, each once, in shards of 117, 26, 37, 85, 11, 53, 89 and 27 cases.
  - Runner time rose from 94 minutes to 109: the eight added jobs each pay for their own setup.
- That run's shares came from one earlier run, and by its own times its slowest shard held 423 seconds of cases: a shard's cases together took up to half as long again as they had the night before. The shares now in the pull request come from the mean of both runs: on either run's times the slowest shard holds about 350 seconds.
- The second run, 49003534701, had the runners to itself and was green in 8.7 minutes. No job waited more than six seconds for a runner.
  - The browser shards took 5.3 to 6.8 minutes and the release gate one more; their test steps took 244 to 326 seconds, against 231 to 434 in the first run.
  - The API shards took 3.1 to 6.5 minutes. Lint, one job, took 7.6.
  - Runner time was 108.5 minutes.
- An independent review of the first commit found no way for an untested change to read as passed, and its check of the second found none either. Its smaller points are fixed in the second and third commits: the search for readers of the record files is wider and passes a line by its own words; the web app's shard count and every step-level condition are held by tests; and the check across the API shards can no longer exit having checked nothing. One case stayed open then, a private field passed over as a comment; it is fixed in the release review's follow-ups on the second part, above. Sixteen faults planted in a copy of the workflow are each noticed by a tooling test.
- The head's own run, 49007290488, was green in 10.9 minutes with the runners to itself. The test steps of browser shards 3, 7 and 8 took 371, 421 and 434 seconds, against 244, 297 and 285 in the second run on the same cases and shares, so a full run by itself takes about 9 to 11 minutes. Runner time was 116.1 minutes.
- The release review passed #583 at that head with no blocker. Over 10,965 layouts of the shard reports, the check across the API shards gave no false pass, and the head's run ran the same 458 test files as master's single job, none twice.
- With the follow-ups, nineteen planted faults are each noticed: the sixteen, a quoted `if` key, a step written in braces, and an upload that only warns when it has no files.
- For the follow-ups on the third part, seven more faults were planted that hide a step's condition in another YAML form. Six of them passed the earlier test unseen; all seven are noticed now, with the nineteen before them. Each of the search's twelve forms and of the nine refused YAML forms is held by a probe: weakened one at a time, and with the six narrower forms of before put back, 27 of 27 are noticed.
- The run of #596's reviewed head a07b22093, 49117679271. Its first attempt failed closed on a fault of the runner: the PostgreSQL service of API shard 4 could not bind its port, the shard failed before any test ran, the check across the shards was skipped and `Test` refused. The second attempt, a full re-run of the same commit, was green in 9.7 minutes, with 111.2 minutes of runner time: the two paths cost a full run nothing. The head that merged, ca8e0989f, differs from it in the record and the README alone; its run, 49125653747, was green in 10.7 minutes with 112.7.
- For the follow-ups on the search for one package reading the other: the tooling tests pass 86 of 86 on Windows and on Linux. Two independent adversarial reviews read these follow-ups before they were pushed, the second after the first's points were applied. Neither found a blocker or a major fault, and their points are applied or written down as limits above. One of the second's was a step back that the fixes for the first had made, which let four unusual spellings of a real read be listed with a reason only. The last revision, which undid that step back, had no review of its own before the pull request was opened; the release review read it and passed #603.
- The planted faults for those follow-ups: 220, each planted alone against #603's fourth commit, of which 219 were noticed by a failing test. The one that was not removes a test's own assertion, that the `Dockerfile` copies from nothing but its own stages, which no other test reads; the copy that assertion guards, planted in the `Dockerfile` itself, was noticed. The run ended after #603 had merged: 112 had been tried when it was opened.
- The first web-only run against master, 13 December 2026: #598's run 49150117725. The scope job answered `web` ("every changed file is a plain file of the web app"). `Test (database gates)`, `API Native Image`, the API's test shards and its required suites were skipped, and the GPU job was skipped by its own rule. The 21 jobs that ran passed, in 84.9 minutes of runner time by the jobs' own times. #601, a web change with a record file beside it, ran in full four minutes later (run 49150534777) in 111.0 minutes of runner time.
- The first records-only run against master after #596, the same day: #600's run 49150153697. `Change scope` and `Test` ran, the other 16 jobs were skipped, and it took 43 seconds from the first job's start to the last one's end.
- By the end of 13 December 2026 five pull request runs had taken the web path against master, at 79.8 to 87.3 minutes of runner time by the jobs' own times, and two the records path, each under a minute. The full runs that passed between them took 104.0 to 115.8. #603's own run, 49163937275, was one of those: 28 jobs and 111.0 minutes.
- For the points on #603. The tooling tests pass 86 of 86 on the pull request's code merged with master 6f2489b50, on Windows and on Linux; at the head of its first two commits they passed 86 of 86 and the gate's tests 458 of 458, on Windows and on Linux. For the record search and the workflow test, 27 of 27 weakened forms and planted rule changes and 26 of 26 planted workflow faults were noticed; an earlier pass of 28 had missed two, a condition that could never be true and a fixture that could not fail, and both are fixed.
- For the search for one package reading the other, in the same pull request. Its new tests were seen to fail before the change, then pass. 256 faults were planted, each alone, against the commit as it stood before its last test lines, and 252 were noticed by a failing test. Three of the four that were not showed tests that could not fail: the rule that keeps the package's own name whole had lost its only case to the new rule for globs; no question mark had been tried with the right length and the wrong ending; and one loop took its characters from the very list it tests. Each is pinned in the commit of the pull request, where the 81 faults of the stretch that holds those three were planted again and all were noticed. The other 175 were not planted again: the two commits differ in their tests alone, by added cases and by three lists of characters now written out, which can only add failures. The fourth is the one of the count above, which removes a test's own assertion about the `Dockerfile`.
- One independent adversarial review read the first form of that commit. It found no blocker and no step back against master. It found that each new rule was tested from a file of one package only, so that 28 of its 32 planted faults passed every test, and that some correct lines could no longer be listed at all: a link with a query string, the address of a route. The commit in the pull request is the revision made for those findings; it has had no review of its own beyond its tests and its planted faults.

## Notes

- 11 December 2026: this file is the first pull request of records alone (#579).
- 11 December 2026, the fast path's first live run: run 48846922034 on that pull request finished in 35 seconds. The scope job found `.github` unchanged from its base, the rule found one changed file and called it records only, and the committed-source policy accepted the head. `Test` passed on that decision. Every other job was skipped, the GPU check among them, and all six required checks were satisfied.
- 12 December 2026: a full run by itself uses every hosted runner that may run at once. The number of runners, not the tests, now limits a shorter run: more API or browser shards than this make other jobs wait, and two runs in flight make each other's jobs wait.

## A follow-up: browser cases on the path a product host takes

- On the development server, where the browser suite runs, the app allows splats; on a product host it does not. So every Grand Hall case goes through the splat welcome before the drawn hall, which no visitor to the product does. Since #615 a case can refuse splats with a key set before the page's first script and open the planner as a product host does.
- Making that the suite's default was measured on hosted runners and not done: there is no CI time to gain today. The fullest desktop planner case went from 18.2 to 18.5 seconds to 22.3 to 22.9 on the quickest runners and from 25.0 to 29.8, with one timeout, on the slowest; phone cases were 1 to 1.5 seconds slower; 205 cases on one kind of runner took 15.0 minutes against 15.2; and 24 cases need splats and fail without them. What a case waits for on that path is the drawn hall's first compile and the curtain's counted frames, and a software renderer is slow at both.
- To be revisited for faithfulness, not speed, once the hall's first compile and the curtain's counted frames are cheaper on a software renderer. It is T-880, deferred, with the task that owns the planner's arrival on slow links.

## Open

- A processor line in the browser shard's log. The shard's job prints nothing about its machine, so every timing argument of 13 and 14 December 2026 had to read the kind of runner from the times of its cases. One line from `lscpu` in that job would settle it. It is a change to `ci.yml`, so it goes through the full path and its own review.
- The first API-only pull request after #596's merge will be the first to take that path against master itself. None had run by the end of 13 December 2026; note its run here.
