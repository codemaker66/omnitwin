# T-1132: tests of the API that prove nothing

- Status: In review, in four requests, one after the other. This page comes with the first of them, part A; each later one adds its own section.
- Impact: 1. Effort: medium. Dependencies: none for part A. Part B lands after the first request of T-1136, which takes out five test files that part B
  would have cut. No change to what the site shows or does, no migration, no setting.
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

## How it was shown that nothing is lost

- Each place was read again on the day: the case that stays, what it asks, and that it runs in CI. Of the suites named above that need a database, each is
  on one of CI's lists of required suites.
- The test files were run on their own before and after. Every case that ran before is there afterwards under its name, or it is one of those taken out.
- No open request and no waiting branch changes one of these files.

## Test cases

Counted from the runner's own result, with every row of an `it.each` as a case: 197 in these files before, 103 after.

## Checked

- On a hosted Linux machine, on the state with one case more taken out: `scripts/check.sh` (lint, the types of the packages that change and of those that
  depend on them, and the tests related to them: 13 files with 59 cases passed; 2 files with 43 cases need a database and are not run there), and the types
  of every package. The one file that changed afterwards was run by itself: 6 of 6.
- Everything else, the cases that need a database among it, runs in CI on this request.
- A reader who had not worked on it compared the cases that go with the ones that stay. One of the 95 on the list held something that no other test holds
  exactly, the limits for the digits of a phone number. It is back, word for word, and five sentences that claimed too much were put right.

## To come

- Part B, tests of the Foundry, rights and splat scripts that read text which another test pins: after the first request of T-1136.
- Part C, routes and sign-in, and part D, services and jobs: each with its own section here, its own count of cases and, for every test taken out, why it
  could not fail or where the same is asked.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.
