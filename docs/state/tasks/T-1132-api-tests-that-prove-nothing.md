# T-1132: tests of the API that prove nothing

- Status: In review, one request after the other. Part A is live (#870, live since 29 December 2026, 09:14 UTC), parts B, C and D are (#874, live since 29 December 2026, 16:23 UTC), and part E is (#883, live since 29 December 2026, 20:30 UTC). This request is part F, the last one.
- Impact: 1. Effort: medium. Dependencies: none for part A. Part B stands on the first request of T-1136, which took out five test files that part B
  would have cut; part C stands on T-1137, which took four other cases out of `assets.test.ts`. No change to what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, after T-1131 and T-1135. The owner said yes on 28 December to taking out what it
  proved is not needed, in small steps, with the site looking and working the same.

## Part A: applied migrations and tables, 1,662 lines, in 19 files

Only tests under `packages/api`. Four files went whole: `coordinate-space-migration.test.ts`, `onboarding-schema.test.ts`,
`phase-layout-snapshot-lineage-schema.test.ts` and `seed.test.ts`. Nothing was written new: 15 lines lost some words, all others went whole.

A test went for one of four reasons: it could not fail whatever the product did; it looked for words in a migration that has been applied, and the deploy
stops at a changed one; another test that stays asks the same at least as strictly; or no code uses what it tested. Below, each kind with the reason or the
place.

- Words looked for in the SQL of applied migrations. The deploy compares the hash of each applied file and stops at a different one, so a changed file
  never reaches the database. A changed old file was never held before the merge by these texts either: they looked for some words, not for the whole. The
  PostgreSQL suites work on what these migrations build. Not each rule has a case of its own there (the triggers of 0049 have none), before this change
  or after it.
- The place of single migrations in the journal. `migration-tail-readiness.test.ts` asks of the whole journal that each file stands in it once and that the
  times rise; the order by name it asks for 0044 to 0066. Two other names that changed places would be stopped by the deploy, which compares the hash that
  belongs to each time.
- Lists that check that a column named in TypeScript exists. Where code uses the column, the compiler stops the build when it is missing. Six of these tables
  are used by no code yet (`processing_jobs`, `scenario_comparisons`, `analytics_snapshots`, `webhook_endpoints`, `external_calendar_links`,
  `email_templates`), and no test names them any more. With the lists went some names of tables and columns typed out a second time.
- `coordinate-space-migration.test.ts` whole. It also read four files of the product. That placing or moving a piece gives it a new token is asked by
  `older-routes-refuse-postgres`, `placed-object-batch-postgres` and `older-routes-held-postgres`; that nobody else writes a piece's row by
  `placed-object-writers.inventory`; that the layout line saves nothing by `socket-identity-postgres`.
- In `event-spine-links-migration-postgres.test.ts` seven of the eight printed lines and four checks beside them. Twice, that a further run changes nothing: the same file
  asks it in four more places at least, and its helper `settleRings` runs until a run changes nothing. That a neighbour's proposal is in the event of its
  enquiry: the same case holds that one event was made, that both are in it, and that no link crosses venues. That each ring lists something: the rows are
  compared whole just before.
- Two cases of `pendingMigrations`, nothing pending and everything pending: the cases that stay ask the first with one row more, and the second through
  `readMigrationReadiness`. The case that names the migrations folder: the one above it
  brings a fresh database up from that folder.
- Supplier and executive as audiences by name: the same file compares both whole lists.
- `seed.test.ts`, which never read the seed. `price-calculator` and `enquiry-venue-slug` read the real one.

What stays: in the files that remain, the comparison of a migration's columns and word lists with `schema.ts` or with the shared types; the case that holds the
people book's limits for the digits of a phone number to the product's own; the keys that hold a row to its venue, the
two cases of `schema.test.ts` on the guest flow replay, and the mark of open work on blank phones: "still takes a blank phone (pre-deploy residue
follow-up: flip to refused)" and the case beside it that says the rule is still to come.

## Part B: Foundry, rights and splat scripts, 1,466 lines, in 14 files

Tests that repeat what is held elsewhere, all under `packages/api`. Two files went whole: `foundry-derivative-execution-barrier-schema.test.ts` and
`runtime-package-revisions-schema.test.ts`. Six lines are new or changed: five lost one word, and one check moved into the case on a complete report.

- Words of applied migrations, as in part A. For 0053 to 0056 `foundry-derivative-execution-candidates-schema.test.ts` compares the whole file by its
  SHA-256 as well. 0039 to 0041 run with the whole folder on PostgreSQL; no suite tries their rules one by one, before this change or after it.
- The place of eight of these migrations in the journal, file by file. `migration-tail-readiness.test.ts` asks the order by name for 0052 to 0056. For 0039
  to 0041 the deploy holds it: it compares the hash that belongs to each time.
- `runtime-package-revisions-schema.test.ts` whole, and with it one comparison with `schema.ts` (three columns, two unique keys).
  `reception-frontier-contract-postgres` finds the columns, the rules and the triggers on the database.
- The weather data's addresses, licence and citation, typed out a second time. The same file compares addresses and citation with the committed data;
  `venue-sky-route` asks licence and citation where a visitor gets them.
- The reception room's scripts: the case on the protected package never asked whether a match was found; "treats visual composition order as part of the
  revision identity" asks it. The address in the source of the two scripts is asked on their reports. Two lines that followed an exact comparison of the
  same value, and one that checked a decision against the schema that had just made it.
- Five addresses of the Foundry routes as text: each gets a real request in the same file.
- The conflict error read back from its own constructor: "rejects a requested revision that is not the next number" asks for the code and both numbers.
- Two of the three cases on the tile publisher's upload decision alone: sending a new file and skipping one that is there are driven through the publisher
  in the same file.

What stays, because the fresh reader showed that no other test holds it: the case on a decision with wrong totals or ancestry (without it nobody would see
that a selection no longer has to account for the coarser copies it leaves out), the case on a published file whose bytes nobody can check, and the check
that the report names the protected package.

## How it was shown for parts A and B

- Each place was read again on the day: the case that stays, what it asks, and that it runs in CI. Of the suites named above that need a database, each is
  on one of CI's lists of required suites.
- The test files were run on their own before and after. Every case that ran before is there afterwards under its name, or it is one of those taken out.
- No open request changes one of these files. One waiting branch does, a later step of T-1136 that
  stands on part B: it takes one more case out of `foundry-derivative-rights-schema.test.ts`.

## Test cases, parts A and B

Counted from the runner's own result, with every row of an `it.each` as a case: part A 197 before and 103 after, part B 188 before and 144 after.

## Checked, part A

- On a hosted Linux machine, on the state with one case more taken out: `scripts/check.sh` (lint, the types of the packages that change and of those that
  depend on them, and the tests related to them: 13 files with 59 cases passed; 2 files with 43 cases need a database and are not run there), and the types
  of every package. The one file that changed afterwards was run by itself: 6 of 6.
- Everything else, the cases that need a database among it, ran in CI on part A's own request
  and passed.
- A reader who had not worked on it compared the cases that go with the ones that stay. One of the 95 on the list held something that no other test holds
  exactly, the limits for the digits of a phone number. It is back, word for word, and five sentences that claimed too much were put right.

## Part C: routes and sign-in, 954 lines, in 31 files

29 files of tests, and two notes that named a file or a case that went (the plan of 9 December, the dry run of 15 June). `email-integration.test.ts` went whole. No
check was written new. 28 lines read differently from before: words taken out, and comments, two case titles and the two notes put right; the line on who saved a frozen layout
now stands in the next case.

- `email-integration.test.ts`, six cases. Two are asked elsewhere: a guest's enquiry is not answered 401 (`guest-enquiry`; 201 in `integration.test.ts`), and an
  administrator's approval is not answered 400 (`enquiries`); a member of staff's is answered 200 (`enquiries-acknowledgement-postgres`). Four hold no value of the product: a status is a number, an imported function is a function.
- Refusals asked a second time of a route: 401 signed out, 403 for a planner or a hallkeeper, 400 for an id that is none, an unknown state of an enquiry, an
  unknown kind of price, a photo without its file; and that an administrator, a manager or a hallkeeper is let through. They stay in `admin`, `client-search`, `hallkeeper-sheet-v2`, `reference-photos`, `spaces`, `pricing-rules`,
  `enquiries`, `revenue-analytics`, `role-vocabulary-routes` and `claim-config`. The sheet as a download: `sheet-pdf-privacy`.
- Public plans, nine cases on words in the route or on a database that never answers. A late save, 409 with both revisions, and a save to a plan that
  is not public, 404 with its sentence: `older-routes-refuse-postgres`. Whether a signed-out reader may open a plan: `client-search-postgres`. A claim: 401 and 400 in `claim-config`, 200 with the secret in `older-routes-answers-postgres`. No new
  picture for a claimed plan: `route-atomicity-postgres`.
- Words looked for in the source of a route, asked by request instead: rooms, entries, conflicts and turnaround rules of the calendar (`crowded-day-postgres`); the
  frozen layout of a phase, the room timeline and who sees its revenue figure (`phase-layout-snapshot-postgres`); a handoff for another venue's layout, and 409
  `EVENT_CONFIGURATION_BINDING_REQUIRED` (`ops-handoff-access-postgres`, `ops-handoff-recompile-postgres`); six onboarding addresses, 401 and 403
  (`onboarding-routes`), and nobody given a platform role (`onboarding-postgres`).
- Words of migration 0086: the hall stands at 55.8593, -4.2491 on a migrated database (`venue-location-migration-postgres`).
- Four bad values of an asset version: a web address as its key, `.spz` beside a `.ply` key, a hash that is none, the room "made-up-room" (`asset-version` in the
  types package). One bad key is still sent to the route itself.
- The dry run of the hold reminders and a retry whose preparation fails (500, the job stays dead, no audit row), both asked in the same file; the log's hook
  (`observability-wiring`); a room that the guest names, filed as chosen (`enquiries-acknowledgement-postgres`).
- Steps 3, 4, 25, 38 and 48 of `integration.test.ts` and one count in step 39: a planner's list of plans is 200 (`older-routes-answers-postgres`), a hallkeeper may
  read the inbox (`role-vocabulary-routes`), the row after its deletion (step 24), a repeated email is not sent (`email`; on the database
  `api-hot-paths-postgres` and `plan-send-postgres`), 401 (`hallkeeper-sheet-v2`).
- One case that only a busy machine could turn red, single lines that follow an exact comparison of the same value, and comment banners.

What stays although the reading had named it, because no other test holds it: a hallkeeper at the Sentry check, `POST /venues` by a hallkeeper and by staff, four
addresses that must stay unknown (404), the older toggle of the hallkeeper's sheet, a phase's new room, one lead for a guest who asks twice, a walkthrough's
enquiry with the guest's own words, PostgreSQL's code 40001, who froze a layout (one line on the save, one on the room timeline), the names of the two limits of the room timeline and the venue's own time zone there, the limit of
270,000 for a picture, a job worker with abandoned handlers, and that the public venue is read without its private columns.

## Part D: services, jobs and the rest, 892 lines, in 32 files

Only tests under `packages/api` and what served them alone. No file went whole. No check was written new. 15 lines read differently from
before: words taken out, and comments and two case titles put right.

- The layout review: `config-review-exhaustive` keeps the table of all 384 combinations of state, state and role, and the unknown states. 293 of the cases that
  went were made by loops over that table. For an administrator the table takes its answer from the product's own list of moves; that list is written out in
  `configuration-review` in the types package, as are the eight states in their order.
- The floor rule, tested again from here: the 10 m square, the L and their points, 10.001 m in and 10.002 m out, are in `placement-containment` in the types
  package; the text of the refusal is in `placement-validation-saves`. One point was missing there, the millimetre outside the first wall; T-1146 put it back.
- In the same file or beside it: limit 25 and offset 50, and a limit below one (`pagination`); a week before is 168 hours, over the change of the clocks in October
  (`hold-hygiene`) and in March (`jobs-local-time`); one minute after a plan that fails (`escalation-scheduler`), and nothing of the request
  that woke it in its pass (`escalation-scheduler-context`); the fingerprints of the alerts (`jobs-alerts`); a
  room of 20 by 10 metres and the places in it (`proposal-layout-snapshot`); the Entrance before the walls (`spatial-classifier-v2`); the sentence of a refusal
  (`competitor-watch-postgres`); a piece sent again beside a new one (`placed-object-batch-postgres`).
- On PostgreSQL, asked by another suite or an earlier case: the closed route for new plans, 409 and nothing made (`plan-closed-postgres`,
  `plan-switches-postgres`); a template under another venue's room, 23503 (`proposal-templates-migration-postgres`); an administrator is shown a colleague's
  proposal, and a hallkeeper's 403 (`proposal-permissions-postgres`), and a venue's list holds its own proposal and nothing else (`test-venue-postgres`); two open deals on one event
  (`event-spine-links-schema-postgres`); the nine counts by name (`event-rules-check-postgres`); the names of seven tables of the event day (`ops-phase-postgres`).
- Asked of the real route elsewhere: five roles that may not adjust the inventory, 403 (`venue-inventory-routes`); who may record an Ops review, and as what
  (`event-architect-ops-reviewers` in the types package, `event-architect-ops-review-postgres`); the live line's address, 404 (`websocket-lifecycle`).
- Words of applied migrations. 0097: that a recorded price belongs to its own venue's competitor and is never changed or deleted, `competitor-watch-postgres` tries on
  the database; the same key on the page checks and the lost bookings, and the migration's lock limit, are tried nowhere, before this change or after it. Its place
  after 0090 the deploy holds by the hash that belongs to each time. A venue's test mark: `test-venue-postgres`. The blank characters of the join of old records (0117;
  0120 left them as they were): the code's own are compared whole with JavaScript's trim (`event-spine-invariant`), and a tab, a no-break space and a blank are tried on
  the database (`event-spine-links-migration-postgres`).
- Cases that hold no value of the product: a built server is there, two methods are functions, a fixture's own sums, how the pg package reads an address, a report
  wider than the one that anybody passes, any answer at the wall of a room or in a room of no size, and lists that the test never fills.
- Single lines that follow an exact comparison of the same value, comment banners, and one header that listed the test titles again.

What stays although the reading had named it, because no other test holds it: a client who signs a changed contract after having signed the first, that a refusal of the letter
assistant records nothing, that nothing is announced
after a failed pass or lost by a trigger's plain error, the names that must not stand in the AI routes, who builds an inventory decision, that a page of rows is
handed on as it is, an empty page and one past the end, and that the shuffle gives all six orders of three rows.

## How it was shown for parts C and D

- For each case and each single line that goes, the value it holds was written down, with the names of the product in it, and the line of a test that stays and asks
  the very same value. Where there was none, the case came back: 42 cases and 7 single lines, the ones under "What stays" above among them.
- 19 places hold no value of the product and cannot turn red by a fault of it, and 5 look for words in applied migrations. They went for those reasons, and not because
  another test asks the very same value.
- For 17 of the findings that say "another test asks the same" a line of the product was broken on purpose, the test files were run, and a case that stays
  turned red. The line was put back each time.
- The test files were run on their own before and after, but for nine that need a database, which were only read again, and `integration.test.ts`, which was read both
  times. Each case that was there before is there afterwards, four of them with another title, or it is one of those taken out.
- A reader who had not worked on it compared the cases that go with the ones that stay. One case held something that no other test holds, a client's signature on a changed
  contract after the first was signed, and two single lines did, who froze a layout. They are back, word for word, and the sentences that claimed too much were put right.
- Two waiting changes of another lane touch files of parts C and D, at other lines: `health-redaction.test.ts` (a new case) and
  `proposal-permissions-postgres.test.ts` (one line).

## Left in, and why

- 36 of the 198 places that the reading named stand in files that others are changing now, and 9 in the five files that the first request of T-1136 takes
  out whole.
- 49 more, whole or in part, because a second look found that they ask something that nothing else asks, or because the cut would need lines written anew.
  12 were no longer there.

## Test cases, parts C and D

Counted from the runner's own result, with every row of an `it.each` as a case: part C 676 before and 604 after, part D 1,467 before and 1,096 after. In nine suites
that need a database the number after is that result less the cases taken out. `integration.test.ts` has settings of its own; its steps were counted in the text, 49
and 44.

## Checked, parts B, C and D

- On hosted Linux machines, on the finished three parts, before they were laid on T-1137: `scripts/check.sh` (lint, the types of the packages that change and of
  those that depend on them, and the tests related to them: in the API 141 files with 2,598 cases passed; 48 files with 1,189 cases need a database and are not run
  there), and the types of every package. All green.
- On a throwaway PostgreSQL of such a machine: `integration.test.ts` 44 of 44, the platform's suites 129 files with 3,043 cases, and the four suites of these parts
  that have a database of their own 133 cases. All pass.
- Everything runs again in the pull request's own CI.
- Two readers who had not worked on it compared the cases that go with the ones that stay, one part B, one parts C and D; what came back is named under
  "What stays" and "How it was shown".

## Part E: the next 27 places, 530 lines, in 27 files

Tests under `packages/api` and what serves them. One product file changes, `utils/pagination.ts`, and only in its comments: the program that comes out of it is
the same. No file went whole. 623 lines went and 93 came in, nearly half of them where three tables became one and where a helper moved up. Of the 27 places 16 went whole,
8 in part, and 3 stay.

- Ten rows and four bodies of the proposal templates that a template or a replace refuses: nothing at all, a guest count on a price a head, a character that
  PostgreSQL cannot keep, half of a character of two halves, a moment outside the years 1 to 9999. `proposal-template` in the types package asks them of the same shapes. In
  `proposal-templates-postgres` stay the rows that show that the route refuses and stores nothing: a claim, 41 lines, two keys it does not know, a blank occasion, a NUL in the name.
- Words looked for in the source of a route, asked by request instead. A save from an old revision, one overtaken while it waits, and the entry in the history with
  its source: `older-routes-held-postgres`; two people at once: `placed-object-batch-postgres`. A claim and its secret in one transaction: `route-atomicity-postgres`, two people at once
  (one 200, one 409) and a failure half-way (500, no owner, the secret kept), and `plan-new-races-postgres`, the claim stopped before each of its statements, the
  last one too.
- Words of applied migrations (0046, 0047, 0048, 0073 and 0074), and the place of 0046 in the journal. The deploy stops at a changed applied file by its hash, and
  `migration-tail-readiness` asks the whole journal.
- The rehearsal of 0073 and 0075, eight cases in `role-vocabulary-postgres`. It built its own tables, laid old rows on them and ran the text of the two migrations;
  no code of the product took part. On the migrated database the file still asks that a manager, a sales person and a caterer are invited, admitted and stored, that
  a manager's edit stands on the feed of changes, and that a role outside the list is refused for a user, for an invitation and, new here, for a membership in each of
  its two roles: the rehearsal had asked that last one of its own tables only.
- A manager's and an administrator's first count of an item, on a made-up database: `inventory-managers-postgres` and `venue-inventory-postgres`, on a real one.
- The price list: a second request signed out (`pricing-rules-read-guard`, and an earlier case of the same file), and a manager at the gate of a new price (a case of the same file goes
  through all four writes; `pricing-desk-postgres` gets 201).
- In the same file or beside it: a second case for the same error of zod; the shapes of the link of the paper check; two of its six states, now rows of the table with
  the other four; the crumbs and the traces of three jobs in the alerts; two statements that change the record of what people were told of a shift.
- Things that stood twice: a helper that reads the code of an answer, a helper of the revenue tests, one of the event spine under two names, the list of a job's states (now the
  shared type), and the guard of the integration suite, now imported from where it is written. Three tables of counts are one, with the same 13 titles.
- A list that the search for work after a commit filled and nobody read. The old and the new search find the same 48 places in the source.
- Comment banners, step names and comments that say the next line again.

What stays although the reading had named it, because no other test holds it: which secret the sign-in hands to its verifier (`auth-session-token` holds the key too);
that a supplier's arrival is refused when it is added 31 hours after the start; that the source of the guest-flow route claims nothing about safety; that a save with
a revision of 0, or one that is no whole number, is refused by the shape of the request; that the candidates of a plan are judged before the transaction begins; that
the code of a claim never names the enquiries, and that a claim is written to the log; that nobody puts leave on another venue's person; that the service itself,
behind the route, refuses a first count by a member of staff.

What no test asks from here on: seven of the ten named refusals of 0073 and 0075 over a database that holds a value outside the lists (the other three were asked by no
test before either), that the two go through over every value the old lists allowed, that they leave everything as it was when they stop and change nothing when they
run twice, and five indexes of 0073 by name. It matters only to somebody who brings a database from before 26 September up to date.

### How it was shown for part E

- For each case that is still asked elsewhere, the case that stays was read beside it, line by line: the same rule, the same kind of person, the same order of steps.
- 14 times a line of the product was broken on purpose and the test file of a staying case was run. Each time at least one staying case turned red, and the line was put back.
- The test files that change were run on their own before and after: 14 here; nine need a database and were read twice instead. Each case that was there before is there
  afterwards, four of them with another title, or it is one of those taken out, or it became a row of the table beside it.

### Test cases, part E

Counted from the runner's own result, with every row of an `it.each` as a case: 470 before and 438 after, in the 23 test files that change.

### Checked, part E

On GitHub's machines, on one tree with every finished step of the clear-up, part E among them:

- The whole suite of the API, in three parts: 7,532 cases, none failed; the 107 suites that need a real PostgreSQL ran every case. The suite `role-vocabulary-postgres.test.ts`, which this part changes, ran there on a real
  PostgreSQL: three cases, all pass. So did the three gates with a database of their own: 3,030 cases in 129 files, 72 and 44.
- `scripts/check.sh` (in the API 222 files with 4,171 cases), and the lint and the types of every package.
- One of the 203 tests of the workflows' own scripts was red there: it reads every workflow file, and those machines bring one of their own, which is not in the
  repository.
- Everything runs again in the pull request's own CI.

### Going back, part E

One plain revert of the request; tried on the state of the branch, it gives back the text of before exactly. The rehearsal stands in a commit of its own on the branch.

## Part F: the last places that were free, 257 lines, in 13 files

Tests under `packages/api`, one helper of theirs, two notes that named them, and one new line in a test of the shared types. No file of the product changes and no test file went whole.
276 lines went and 19 came in.
The list had 55 places. 13 went whole and 2 in part. Seven had gone already with earlier parts; four wait, because their files wait for an answer or for something else that
has to come first; one belongs to T-1148, which rewrites the same file; and 28 stay, because each holds something that no other test asks.

- The turnaround between two bookings of one room, two cases. A dinner that leaves together with the next event's own set-up, or five minutes before it, is a row of the case below, with
  both orders of the starts and the same minutes. Two clients inside another event's build are asked with the same times in a case of the same file. The plain rule against the
  engine: 10,000 arrangements, in two cases that stay.
- The text of three applied migrations, 0060, 0090 and 0095, five cases and half of a sixth. The deploy compares the hash and the time of every applied file with the database and stops at a
  different one. On a migrated database the end state is asked in suites that CI requires. A booking and its event: `booking-event-bind-postgres` runs 0090 over a
  database written before it and compares the rule, both keys, every status and the list of what a person has to look at. The records of suppliers: `supplier-records-kept-postgres` reads both
  keys by name and has the deletes refused. The ledger: `seed-canonical-assets-postgres` compares all of it with the files. The columns, keys, checks and
  indexes of 0060 and the trigger of 0063 are still asked in the same case, which has a title that says so.
- The key of a line on the hallkeeper's sheet, made twice from one row and compared with itself: two cases compare it letter for letter, and one asks that it stays the same
  after a second save.
- Who sees the money and who sees the use of the rooms, four requests a second time: each is a row of the two tables of roles just above.
- A room of two corners, refused a second time by the same address for the same person.
- A case that compared the table of its own file with itself. The case above asks of each pair that the answer is the first one's and not the second's.
- After an exact comparison of the same value: the same answer read once more in another form, five names that must not stand in it, the length of a day or a week after both of its ends, the
  foreign frames of the room's timeline field by field, and "is there a conflict?" one line before its words are read.
- A list of job kinds built only to see that four names of the test differ, a method that read one element for its one caller, three banners.

What stays although the reading had named it, because no other test holds it, among others: that a signed-out person, a hallkeeper and a client cannot start the clean-up; that a hallkeeper cannot start the
check of the alerts; that a bad token does not open the hallkeeper's sheet; that sign-in addresses which were taken away stay away; that an enquiry from the walkthrough keeps the guest's own words;
that a refused request to the AI leaves nothing in its ledger; that a manager's list of proposals holds exactly the venue's one; that the route which freezes a layout names PostgreSQL's own refusal of two at
once; and that the source of the change feed says neither 'certified safe' nor 'legally compliant'.

What no test asks from here on: that the text of 0090 sets a limit for its wait on a lock and takes it back at the end, and that it holds no statement that deletes a row, a table or a
column; the real run still counts the events before and after. The file is applied and cannot change. The times of 0059 to 0066 are compared with the files, no longer
with numbers written by hand. The keys of one sheet built twice are no longer compared in order (the case that stays sorts them first); the order of a
whole sheet is asked by `sheet-release-identity`, against a recorded one.

### How it was shown for part F

- For each case that is still asked elsewhere, the case that stays was read beside it, line by line: the same rule, the same person, the same values.
- 22 times a line of the code was broken by hand and the test file of a staying case was run. 20 times a staying case turned red. One break is caught by nobody, before or after: a room of two corners is
  refused by two locks, and with both open the staying case turns red. The last one was the length of a default part of an event's day, which only
  PostgreSQL would have noticed (`event-spine-links-migration-postgres`): `event-phase-graph.test.ts` of the shared types asks all eight now, and each of them, changed alone, turns it red.
- 174 more small breaks were made by a program in the code that the cut cases on the turnaround, on the lines of the sheet and on the checks before a save run through. Each was
  tried on the old and on the new text of the test file: 142 turned both red, 32 neither, and none only the old one.
- The test files that change were run on their own before and after: six here; three need a database and were read twice instead. Each case that was there before is there afterwards, one of them
  with another title, or it is one of those taken out.
- Those three, once more. `revenue-analytics-authority-postgres`: a program broke the code place by place, each place alone and on a real PostgreSQL; the requests that go noticed 82 of the breaks, and
  cases that stay notice every one of the 82. `jobs-two-process-postgres` loses only the list that was built and thrown away. `phase-layout-snapshot-postgres` was read line by line: what goes asks the
  list that the migration tool itself keeps, or follows from a line that stays in the same case.

### Test cases, part F

Counted from the runner's own result, with every row of an `it.each` as a case: 249 before and 237 after, in the nine test files of the API
that change. The file of the shared types gets a line, not a case.

### Checked, part F

On GitHub's machines, on one tree with every finished step of the clear-up, part F among them:

- The whole suite of the API, in three parts: 7,501 cases, none failed; the 107 suites that need a real PostgreSQL ran every case. The three test files of this part that need one ran there: 72 cases, all pass. The three gates with a database of
  their own passed too: 3,031 cases in 129 files, 72 and 44.
- The whole suite of the shared types: 4,674 cases in 171 files.
- `scripts/check.sh` (in the API 139 files with 2,847 cases; what it leaves out there for want of a database ran in the whole suite), and the lint and the types of every package.
- One of the 205 tests of the workflows' own scripts was red there: it reads every workflow file, and those machines bring one of their own, which is not in the
  repository.
- Everything runs again in the pull request's own CI.

### Going back, part F

This part went up in one request with the fourth request of T-1139, the web app's last small leftovers; the two have no file in common. The request lands as one commit, so a plain revert takes
both back. This part alone comes back by applying its three commits of the branch backwards, the newest first: `48119ce7575`, `1280cf0decf`, `e661b374729`. Tried on the state of the branch: the text of before,
exactly. Each of the three comes out alone too.

## Going back

Parts B, C and D landed as one commit, so one plain revert brings the three back. A single part comes back by applying its own commit of the branch backwards:
part B `98df611b9cd`, part C `7d62c7e38c3`, part D `d06d47e4134`.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.
