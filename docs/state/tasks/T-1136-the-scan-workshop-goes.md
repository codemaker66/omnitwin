# T-1136: the scan workshop goes

- Status: In review: the sixth of several requests under this number, the recipe compiler, and the versions 1 and 2 of the map and the checklist. The ones before it are live (#869, live since 29 December 2026, 09:39 UTC; #877, live since 29 December 2026, 14:23 UTC; #879, live since 30 December 2026, 11:14 UTC; #901, live since 31 December 2026, 12:25 UTC; #902, live since 31 December 2026, 13:04 UTC).
- Impact: 2. Effort: large, in small requests. Dependencies: none. No page of the site changes; the small app shows one panel less since the fourth request; no migration, no setting.
- Source: the owner's decision of 27 December 2026, after the reading of the whole code from 24 to 26 December.

## What it was

Machinery of July 2026 that was to take in new scans, check them by itself and have computers work on them. No page and no job of the site uses it, and it
has been paused since that month. About 76,600 lines in five places. The owner was told that it can be fetched back from the history on the day somebody
wants it, and said that it goes. To see any file of it again: `git show 68a0307b6897ef250fe29f77978b5adb0bf9cf80:<path>`.

That number also holds some 1,860 lines of an older thing, April's machinery for training a model on a rented computer (`infra/runpod`,
`venviewer_training`, `configs/training`). It was not named to the owner, and decision D-016a keeps it, so it stays until the owner has been asked about it.

## In which order

| Request | What goes | State |
| --- | --- | --- |
| 1 | the API's part: six admin addresses that nothing calls, and the modules that were to start work on other computers | #869, live since 29 December 2026, 09:39 UTC |
| 2 | the website's part: a review screen that no page opens, and its calls to the API | #877, live since 29 December 2026, 14:23 UTC |
| 3 | the container plan that nothing starts, and what the package kept to hand out work and keep its book | #879, live since 30 December 2026, 11:14 UTC |
| 4 | the small app's panel for a preview, which no command could switch on | #901, live since 31 December 2026, 12:25 UTC |
| 5 | four shared rules that lost their user; the quality report, the venue package and the gate before a job | #902, live since 31 December 2026, 13:04 UTC |
| 6 | the recipe compiler with its compiled plan; versions 1 and 2 of the map and the checklist | this request |
| later | small things in the parts that stay which nothing uses | after these |

## What the owner was promised, and how it is kept

1. **The small app that looks at a scan's files stays.** It is the command `local-app` of `tools/reconstruction-foundry`, on the parts of
   `packages/reconstruction-foundry` that it stands on: those parts stay too. After each request it is started on a small folder and used: its page
   opens, it makes its four papers, refuses a wrong key and stops. With the first two requests taken out it did all of this on 28 December, on one of
   GitHub's machines and on a Windows PC. The 701 tests of its package and its own 370 passed as well.
2. **A look for checklists that were saved in July, and what is needed to read them is kept.** The look is finished: every drive of the computer on
   which the workshop was built was searched, by the names of the files and by the mark inside them. Folders that hold sign-ins or private records were
   left out on purpose. It found 28 papers that the small app saved between 16 July and 9 August 2026, six of them checklists: one each of the versions 3,
   5, 6 and 7, and two of version 4. (The record of the first request still said that no checklist had been found.) Every paper was copied, and the
   programs that read them were put beside the copies.
   - The code that stays reads 14 of the 28, among them the four checklists of the versions 3 to 5.
   - Nine more, among them the checklists of the versions 6 and 7, are read only by the branch `feature/diary-p0-slice-3`
     (`9c98b293e984ddf2876c65360d873e7ed03ab539`), and three drafts of looking at a scan file only by the branch `codex/universal-foundry`
     (`2ba77de2deaa35b5d7196a989d403e85e321be6e`). **Neither branch may be deleted.**
   - Two are read by none of the three. The first map, of 16 July, has the mark of a form older than version 1, for which none has a reader. One list of facts
     was saved before the code changed its limits, which each such list repeats. Both are plain text and can be read as they are.
   - The readers of the versions 3, 4 and 5 stay for good. Those of the versions 1 and 2 go with the sixth request: the look has ended, and none of the 28
     papers is a map or a checklist of either.
3. **The check on the Grand Hall's alignment records and the three small tools for building the tour stay.** This request does not touch them.

## What else stays

- Every scan, photograph and result of one. Every migration, table, stored row and stored file.
- In the API, the register of scan releases: `routes/reconstruction-foundry.ts`, with its admin addresses under `/admin/reconstruction-foundry` and the
  public address of a venue's active release. No page calls it today either, but the owner has not been asked about it.
- What the live API takes from `packages/reconstruction-foundry`: the picture reader that it checks at its start (`index.ts`), the storage, release and
  signature checks of the register (`services/reconstruction-foundry-integrations.ts`), and the two functions that stored checksums rest on
  (`services/runtime-package-revisions.ts`). The required check of the API's image goes through the same package. The later
  requests keep all of this as it is, and that check proves no less than before.
- `scripts/register-reception-room-mobile-frontier.ts`, which takes a part of the tool: it stays, or its part moves to it first.

## What went in the first request: 27,106 lines

- 31 whole files (26,999 lines). The route file `foundry-derivative-rights.ts` with its two services: six addresses under
  `/admin/reconstruction-foundry/derivative-rights` for the terms and the reviews of what may be made out of a scan. Nine modules that were to start work
  on a rented machine or in a closed box on a computer of one's own. Their 15 test files, three test helpers and one fixture.
- 107 lines in four files that stay: in `index.ts` the lines that made the two services and opened the six addresses; one name in the list of
  `refused-connection-answered-503.test.ts`; one line of the table of test times; and in `foundry-product-lock-postgres.test.ts` the part that read a
  refusal of the database through one of these modules (four cases, added on 25 December). The lock cases beside it stay.

## What went in the second request: 1,166 lines

- Five whole files of the website (1,173 lines): `api/reconstruction-foundry.ts`, three files under `components/dashboard/foundry` and their test. They were
  parts of a review screen for scan releases: the release in detail, the form for signing it, the dialog for approving, publishing and rolling it back.
  The finished screen is on the branch `feature/diary-p0-slice-3` and never came here.
- Words put right: a comment in `router.tsx` that named a dashboard which does not exist; in the tool's README, the architecture page and the runbook, that
  there is no screen and which two addresses of the API do the step, with what they take and give back; in the platform roadmap, the owner's answer, and the two rows that
  still counted the screen and its dialogs.
- No route and no other component imported one of the files; one test did, and its five cases went with them. The site was built before and after on one of
  GitHub's machines: 2,787 files, and none differs by a byte.
- The register's own addresses in the API stay. Nothing on the site calls them, as before; the steps in the runbook go through them.

## What went in the third request: 24,532 lines, in two commits

**The container plan (5,992 lines, ten whole files).** The workshop was to make a preview of a scanned object inside a closed container. That road was never
finished: no image, no script and no command starts it. Gone are, in the tool, the check of a container's image, the rules that such a container would have to
keep, with the receipts that would prove it, and the program that would run inside it; in the package, the format in which the two sides would have talked and
the worker at the far end; and the test of each. 97 cases went with them.

**What the package kept to hand out work and keep its book (18,540 lines).** 23 whole files (18,417 lines):

- ten files of code: the first job dispatcher, the comparison of rented computers, the worker that was to read sources by itself, the run ledger and its
  states, the format and the writer of a worker's results (which refuses to run outside a test), the readers of signed evidence and of a runner's transcript,
  and the reader for ordinary point clouds, made for version 6 of the file check. That version was finished on the branch `feature/diary-p0-slice-3` and never
  came here; what writes and reads its papers is there, with its own copy of this reader;
- their ten test files, one test helper, and the two documents under `docs/specs` that only one of the tests read.

And in files that stay: 75 lines of the package's list of exports, five of `.gitattributes`, two paragraphs of the tool's README, and the half of one test
case that asked the writer to refuse. 178 cases went.

**How it was shown that nothing uses them.** One search over the whole tree for every path, bare name and exported name (78 exported names in the first
commit, 188 in the second). For the second commit also a walk from everything that stays, the small app, the tool's other commands and the live API, through every import: it
reaches none of the ten. Only one of them (`execution-control.ts`) was ever used outside the package by anything but a test: by three files of the API that went
with the first request, and by a check script that went earlier (T-1026).

**Words put right.** The workshop's plan and its system design say where they begin that this is the plan as it was, paused since July, and what is no longer
in the code. The architecture page and the operator's runbook no longer call the paused work today's.

## What went in the fourth request: 10,901 lines, in two commits. The small app shows one panel less

This is the one request of this number that changes something a person can see: the small app that looks at a scan's files no longer shows the panel "Optional
offline GLB format preview" at the end of its page. The panel always said that it was blocked, because no command that ships could ever switch it on: it needed
a key and a signed permit that another program would have to hand over when the app starts, and `cli.ts` gives the app the source and the port, nothing else.

Every step that a person can take is as before. It was gone through in a browser before and after, on the same three files: read, choose, build the draft, build
the plan, check the files again, save the receipt, stop. The words are the same but for the panel and for what the page says of it when it is stopped. The app's
page and what answers it change together, in this one request.

- 12 whole files (9,743 lines), six of them code: in the tool what ran the preview, its second check and the two workers they started; in the package the
  repacking itself and the signed permit for it. Their five test files, and the program that once showed the panel in a browser.
- In files that stay: the panel and its script, its five addresses under `/api/offline-normalization-preview`, its two fields in the app's answers, its exports,
  six cases that asked for it, and what the README said of it.
- Two libraries stay in the package's list although nothing in it uses them now, `@gltf-transform/core` and `@gltf-transform/extensions`: the tool that reads the
  Grand Hall's model takes them from there (`tools/grand-hall-survey/modules.mjs`).
- 98 cases went and five are new, because only the preview's tests had asked it: that a session whose time is up keeps trying until its stop is confirmed; that a
  release signature which no trusted key made is refused (the live API uses that check); that the page asks before a running file check is stopped or its tab
  closed; that a request may name its fields in any order, asked by stopping a file check for now and starting it again from the beginning; that a folder with a
  GLB model gets its facts. Five older cases ask more than before: three that an answer names its type, one that a plan request without this session's token is
  refused, one that none of the app's seven papers can be downloaded while it stops.
- Two of the five new ones, and what the older cases ask of a plan request, of the plan file's type and of the downloads, are the second commit. They were found by breaking
  the code that stays, place by place, and seeing what only the tests that go had noticed; the downloads by a reader: one of the tests that go had asked the
  panel's own address while the app stops, and none that stays asked it of the papers. One line there is new: a plan request that does not say which page it comes
  from is refused. Fifteen breaks made one at a time were each noticed by one of them. (Two guards keep the downloads shut then, and either alone is enough: the
  case notices when both are gone.)

## What went in the fifth request: 9,065 lines fewer, in two commits, and a check that came back in a third

“Lines fewer” is what was taken out less what was put in, tests and notes included, in this section and the next.

**Four shared rules that lost their user (7,143 lines fewer: 7,232 taken out, 89 lines of tests put in).** Rules in `packages/types/src` for the terms of what
may be made out of a scan, for who keeps the papers of those terms, for the work order of a derivative, and for the wish to stop a running job. The first
request took the code that used the first three; the fourth had only its own test.

- Nine whole files (7,163 lines): `omnitwin-foundry-derivative-execution-v1.ts`, `omnitwin-foundry-derivative-rights-custody.ts`,
  `omnitwin-foundry-derivative-rights.ts`, `omnitwin-foundry-stop-intent.ts`, their four tests, and the design draft
  `docs/specs/omnitwin-foundry-authenticated-result-evidence-v1.md`.
- 69 lines in four files that stay: four in the index of the shared rules; the case in `foundry-derivative-rights-schema.test.ts` that pinned three digests of
  theirs (58 lines); one line of `.gitattributes`, for a kind of file that is no longer there; and the entry that quoted that line in the list of the check on
  record-only changes (six lines).
- One search over the whole tree for the 182 names that the four files gave out: outside them only their tests, the index and that one case. Studio's packed
  file `packages/studio/plan/review.js` holds a copy of its own and is not touched. Migrations 0054, 0055 and 0057, which hold the names of these papers, stay
  with their tables; so do `packages/api/src/db/schema.ts` and the case beside the one that went, on the numbers of PostgreSQL.
- 132 cases went. One of them also held a rule that stays: a job may not use a file whose commercial use is not allowed (`validateFoundryJobRights`).
  `omnitwin-foundry.test.ts` asks it now, with five more new cases on rules and words of the same file whose only tests went with this request or the next: the
  right to redistribute (two), two stages of one name, the words for rights and evidence, and the kinds of step, network access and checkpoint.

**Quality report, venue package and dispatch gate (1,934 lines fewer: 1,962 taken out, 28 put in).** Inside `packages/types/src/omnitwin-foundry.ts`: the
quality contract and report of a finished scan, the canonical venue package, the approvals and the confirmation before a job may start, the decision to start
one, and the plan that a provider hands back. 1,190 of that file's 2,750 lines went, and the lines that asked them in four tests.

- What stays in it: what recognises a file, the intake manifest, the job with its checksum, and `validateFoundryJobRights`, which the tool's command that writes
  a plan uses.
- One search for the 51 names: only the file, its two tests and two cases of the package held them in code of ours; Studio's packed file holds a copy of its
  own. Checks of the database hold the version marks of two of the papers and are not touched: that of the rights policy in migration 0053 (two places), that of
  the subject of a job's approval in 0053, 0054 and 0057 (one each). The two cases of the package asked the gate whether a plan may run. The first still asks
  each plan's intent (`plan_only`), the second that execution is not authorised.
- Three notes under `docs/specs`, `docs/architecture/omnitwin-foundry-system-architecture.md` and row T-502 of `docs/state/tasks.md` say that the rules are
  gone.
- Nine cases went (`omnitwin-foundry.test.ts` 24 to 19, `omnitwin-foundry-truth-hardening.test.ts` 11 to 7). One that stays is written anew: a job to run on
  this computer is taken without an approval and refused with one, a job on a rented computer the other way round.

**A check that comes back (12 lines, the third commit).** About 130 fields, of the runtime manifest, of an asset's versions and of the scan's papers, take
their names by one rule (`RuntimeManifestKeySchema`): small letters, digits, dots, dashes and underscores, and a letter or a digit at the start. A case that sent
a name outside it went with the rights papers. Found by breaking the code that stays, place by place: with the rule taken out, only that case had noticed. Six
short cases in `runtime-venue-manifest.test.ts` ask the rule itself; five breaks of it, made one at a time, were each noticed by them.

## What went in the sixth request: 10,039 lines fewer, in four commits

**The recipe compiler and the compiled plan (4,078 lines fewer: 4,274 taken out, 196 put in, 167 of these in tests).** The small app's "Build plan preview"
hands the preview an empty list of worker programs, so its first gate always says what is missing. What came behind that gate never ran in the app: a recipe for
the machines, a compiled plan and its price.

- That half of `plan-preview.ts` (1,465 lines to 931) and of `pipeline-recipe.ts` (938 to 393) in `packages/reconstruction-foundry/src`;
  `packages/types/src/omnitwin-foundry-execution.ts` whole (1,150 lines) with its test; the one line of `local-app.ts` that handed over the empty list; and one
  type of `omnitwin-foundry.ts` that only that test used.
- What stays: the sorting of files into stages, which the app's outline and the preview use; `workerProfileSha256s` in the answer, always empty; and the words
  of a compiled plan in the preview's schema, although nothing makes one now. A preview that says its gate is clear is refused, as before; one that also carries
  the compiled papers was accepted before and is refused now.
- 372 made-up receipts, drafts and choices (each of the 36 kinds of file, kept, left out and refused, and 64 broken inputs) went through the draft and the
  preview before and after: the same letter by letter, checksums included. The app itself, asked over its own local page with the clock standing still, gave
  2,184 answers, the same letter by letter. One word changed on purpose, to see that the comparison notices a change, showed in 230 rows.
- 67 cases went and five are new in this commit (`omnitwin-foundry-execution.test.ts` 55 to none, `pipeline-recipe.test.ts` 15 to 7, `plan-preview.test.ts` 11 to 9,
  `plan-only.test.ts` 17 to 19, `omnitwin-foundry.test.ts` 19 to 20). The cases that went were also the only ones to hold some rules of parts that stay, and the
  new ones ask them: a reviewer's name has no hidden marks and a time is exact UTC; training in any one step keeps a plan off this computer; the rights of every
  step and file are checked, and each missing one is named; a price is rounded to a millionth of a dollar; the routes of a plan come in one fixed order; the two
  AI steps of the sorting, also for a single picture. One of them also asks, for the first time, that the step for semantics gets the floor plan.

**Versions 1 and 2 of the map and the checklist (6,066 lines fewer: 6,261 taken out, 195 put in).** The app writes version 5 of its readiness map and of its
checklist. Versions 1 and 2 were four files of their own that only tests called.

- **The look for July's papers has ended, so the promise that kept these readers has run out.** The first request's record said that what reads versions 1 to 4
  stays until then. The look found 28 papers, saved between 16 July and 9 August 2026, and none is a map or a checklist of version 1 or 2. Its six checklists
  are of the versions 3 to 7, its maps of the versions 3 to 7 and one of a form older than version 1 (mark v0), for which neither this code nor either of the two
  branches has a reader. All 28 are copied, with the programs that read 26 of them. What reads versions 3 and 4 stays for good, beside version 5.
- `source-readiness.ts`, `source-readiness-v2.ts`, `operator-evidence-checklist.ts` and `operator-evidence-checklist-v2.ts` in
  `packages/reconstruction-foundry/src` (6,010 lines), and their 28 lines in the index. What stays: versions 3, 4 and 5 of both, all five versions of the source
  facts, and the receipt.
- **What it costs.** Should a map or checklist of version 1 or 2 still turn up, this code can no longer check it. `docs/architecture/reconstruction-foundry.md`
  and `docs/operations/reconstruction-foundry-runbook.md` say it and name the command that shows the old code.
- The 28 papers were put to the readers of before and after: the same answer for each. The app's 2,184 answers once more: the same letter by letter.
- No case went. 27 cases that asked version 1 or 2 now ask version 5, which has the same rules. One rule broken on purpose in its map and one in its checklist
  were noticed by them, and by none of the three test files of the package that asked version 5 before.

**Three cases that come back, and two that are new (103 lines, the third commit).** The code that stays was broken on purpose, place by place, and some breaks in the
plan preview had been noticed only by the tests that go. `plan-preview.test.ts` (9 to 13 cases) asks them again: each blocked route says why in words of its own; a
preview for one route alone is made, on this computer or in the cloud; a blocked preview without a reason, or with a route that could run, is refused. Two lines are
new: a preview for no route is refused, and a route whose limit is exactly the size of the files is not too small. Of 14 breaks made one at a time 13 were noticed by
these; the last changes nothing, because the function that explains a blocked route is only ever asked about three reasons. A reader found two rules that no
test asks once these parts are gone: a route's reasons stand in one fixed order (`plan-preview.test.ts`), and a picture whose name says it is a film is taken for the
picture it is (`source-readiness-v5.test.ts`; version 4 has a case for it, version 5, which the app writes, had none). Each has a case now; five breaks of the two
rules, made one at a time, were each noticed by them.

**One file more in a case that stays (2 lines, the fourth commit).** Two of the cases that moved from version 1 to version 5 had also asked something of version 1 of
the source facts, which stays: a file of no kind that is known is not read as a SOG, and is not taken for a closed XBIN file, which would keep every fact of the
delivery back. None of the five test files that still ask version 1 asked it there. The case in `sog-source-pipeline.test.ts` that asks version 1 about a SOG has such a
file beside it now; the two breaks, made one at a time, were noticed by it. Of version 5 six cases ask each of the two.

## How it was shown that nothing uses the first request's files

- For each file one search over the whole tree for its path, its bare name, the names it exports and the addresses it answers: code, tests, tools,
  scripts, workflows and notes. Outside the files that go, only the four files above named them. Older plans and reports that name them are history.
- The API was started before and after, without a database, and wrote out every address it answers: 410 lines before, 404 after. The six that are gone are
  the six above; all others are the same.
- No package of the API loses its last user. No test helper that stays loses its last user.
- How the API reads a refusal of the database (`utils/sql-state.ts`) keeps its own tests, on made-up errors and on a real PostgreSQL: a duplicate in
  `forward-book-postgres.test.ts`, a deadlock in `placed-object-batch-postgres.test.ts`, a value that cannot be stored in
  `refused-input-postgres.test.ts`.
- Of the open requests one changes one of these files, #849, three other lines of `index.ts`; the two join by machine. A waiting branch of T-1058 changes
  the line beside ours in `refused-connection-answered-503.test.ts`: whichever lands second joins that one line by hand.
- The six addresses were the only code that wrote or read their five tables; the one that recorded a review also read two more, for approvals and for
  withdrawn policies. Nobody has looked whether the live database holds a row in them: that takes the owner's word. If a terms document was ever stored
  there, it stays there and can be read only in the database itself.

## Checked, first request

On one of GitHub's machines, with this change on 9d2b8a65f4d:

- `scripts/check.sh`: lint, types and the tests related to the change. In the API 1,289 cases passed; 627 were left out there, because they need a
  database.
- The types of all nine packages, and the API's production build.
- The addresses that the API answers, written out before and after: 410 lines and 404.

The suites on a real PostgreSQL (the ten lock cases of `foundry-product-lock-postgres.test.ts` among them), the whole suite of the API and the check of its
image ran in the pull request's own CI, all green.

## Checked, second request

On one of GitHub's machines, with the first two requests' changes together:

- `scripts/check.sh` (lint, types and the tests related to the change) and the types of all nine packages.
- The site built before and after: 2,787 files, and none differs by a byte. The 55 cases on the built site passed.
- The tests of the small app's package (701 passed, 2 left out) and of the small app itself (370 passed), and the app started and used.

After that run only words in three notes changed: the platform roadmap, the runbook and the tool's README.

## Checked, third request

On one of GitHub's machines, once with this request on the first two and once with every later part of the workshop as well:

- `scripts/check.sh` (lint, types and the tests related to the change), the types of all nine packages, and the builds.
- The whole suites of the package (505 cases, one more is left out on Linux) and of the tool (292); after the later parts 462 and 216.
- The small app, started and used: its page opens, it makes its four papers, refuses a wrong key and stops. The tool's other commands ran as before.

## Checked, fourth request

On GitHub's machines, on 30 December, on one tree with every finished step of the clear-up, this one among them:

- `scripts/check.sh` (lint, types and the tests related to the change), and the lint and the types of every package.
- The whole suites of the scan package (479 cases, one more is left out on Linux), of the tool (215) and of the shared types (4,684).
- The API's own tests, its required PostgreSQL suites among them (7,592 cases), and the built site with its three tests.
- The small app, started and used: its page opens, it makes its four papers, refuses a wrong key and stops. The tool's help names all eleven commands, a wrong name is refused, and `inspect-intake` reads a small folder and writes its receipt.
- The second commit, tests alone, was made after that run. CI ran it with the request (run 52960090311), every case green.

## Checked, fifth request

On GitHub's machines, on 30 December, on one tree with every finished step of the clear-up, this one among them:

- `scripts/check.sh` (lint, types and the tests related to the change), and the lint and the types of every package.
- The whole suites of the scan package (479 cases, one more is left out on Linux), of the tool (215) and of the shared types (4,684).
- The tests of CI's own scripts, those of the script whose list this changes among them. One of the 205 fails there whatever the change is: it asks about the workflow file that starts these machines.
- The API's own tests, its required PostgreSQL suites among them (7,592 cases), and the built site with its three tests.
- The small app, started and used: its page opens, it makes its four papers, refuses a wrong key and stops. The tool's help names all eleven commands, a wrong name is refused, and `inspect-intake` reads a small folder and writes its receipt.
- The third commit, tests alone, was made after that run. Its file passed by itself, and CI runs all of it here.

## Checked, sixth request

On GitHub's machines, on 30 December, on one tree with every finished step of the clear-up, this one among them:

- `scripts/check.sh` (lint, types and the tests related to the change), and the lint and the types of every package.
- The whole suites of the scan package (479 cases, one more is left out on Linux), of the tool (215) and of the shared types (4,684).
- The API's own tests, its required PostgreSQL suites among them (7,592 cases), and the built site with its three tests.
- The small app, started and used: its page opens, it makes its four papers, refuses a wrong key and stops. The tool's help names all eleven commands, a wrong name is refused, and `inspect-intake` reads a small folder and writes its receipt.
- The third and the fourth commit, tests alone, were made after that run. Their files passed by themselves, and CI runs all of it here.

Going back: a plain revert, the newest request of this number first.
