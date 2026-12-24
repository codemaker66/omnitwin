# T-1055: tests that failed with nothing wrong in the change

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: one day. Dependencies: none. No behaviour of the product changes: one option on a CI database service,
  one check of the workflows, one database suite, and an answer from a function whose only caller did not need one.
- Source: the owner's request of 24 December 2026 to find and mend the causes of every flaky check, from CI's own data. A
  script sorted the logs of all 449 failed jobs from 3 to 24 December 2026; the 84 it could not explain by the change itself,
  and every browser case that needed a second try, were read by hand.

## What changes

1. **The journeys' PostgreSQL starts with `--init`** (`.github/workflows/journeys.yml`). ci.yml's two services have had it
   since T-989; this third one was missed. `.github/scripts/database-services.test.mjs` now requires it of every PostgreSQL
   service in every workflow, and "Browser gate tooling" runs it.
2. **The acknowledgement suite waits for one case's emails before the next case begins**
   (`packages/api/src/__tests__/enquiries-acknowledgement-postgres.test.ts`). `workBesideSettled` in
   `packages/api/src/db/connection-wait.ts` now answers whether anything was left when its time ran out, and
   `helpers/nothing-left-running.ts` fails on it. Seven fixed waits of 600 ms before "nothing was sent" wait for the same
   thing instead.

## What it rests on

**The database.** Job 157184410544 (21 December) shows PostgreSQL ending every session because a process that was not its own
ended with code 2. T-989 explains it. The same was reproduced on 24 December with PostgreSQL as the first process of a process
namespace, and did not happen with a small process in front of it. The check was red on journeys.yml before the option was added.

**The emails.** Job 158507818018 (23 December): the emptying of the tables and an email of the case before each held what the
other waited for, and PostgreSQL ended one of them. #788 put the tables in the email's own order, which
ends that deadlock. The email was still on its way, though, and could land among the next case's rows, which count what was
sent. The new case holds an email back with a taken connection and shows that the emptying waits for it.

## Read, and already mended by someone else

Each was seen before the change named and not in any run since, on pull requests and master, up to 24 December. "Green" counts
whole runs of the jobs that hold the case. Three of these were rare (about one run in 150 to 360), so a clean stretch alone is
thin proof for them.

| Case | Last seen | Mended by | Green since |
| --- | --- | --- | --- |
| Planner, right-click and right-drag | 23 December | #769 | 43 |
| Day Board, a supplier marked gone, with Undo | 22 December | #723 | 151 |
| Foundry preview, the message to the helper | 21 December | #715 (T-989) | 194 |
| Diary, a booking saved from the drawer | 21 December | #696 | 217 |
| Performance, the page load budget | 16 December | #691 and #694 | 206 |
| Planner, the resolve with reduced motion | 16 December | #687, by inference | 213 |
| Find on a phone | 3 December | #527 (T-748) | 613 |
| Planner, held notes | 20 December | #677 | 197 |
| Web vitals, in shuffled order | 21 December | #695 | 221 |
| Warm-up of the test server | 15 December | #626 | 344 |
| Enquiries desk, the truth about a lead | 13 December | #606 | 397 |
| Sandbox, Ctrl+C | 14 December | #610 | 464 |
| Day Board in the browser | 9 December | #558 | 495 |
| Database images from Docker Hub | 16 December | #668 | 306 |
| A database port already taken on the runner | 17 December | #670 (T-921) | 291 |
| Journey 17, "Response has been disposed" | 23 December | #770 (T-1009) | 46 |

The Find case is worth a word. It types straight after the shortcut, which looks like a test in too much of a hurry, but the
fault was the product's: the page took the keyboard from Find as it arrived. T-748 mended that. The case stays as it is, because
typing at once is what catches it.

## Open

- Page tests that look before the page has caught up are mended together in a task of their own, not here.
- On 22 December (job 157316047844) Chromium crashed as it started, once in 740 whole runs of the browser jobs. No cause in the code was found.
- Other suites still wait a fixed time before "nothing was sent": `enquiry-email-failure`, `public-enquiry-trap`,
  `configuration-review-email-failure`, `configuration-review-loop`, `clerk-offboarding` and `venue-team-removal`. They cannot
  fail by chance, but they could pass while an email was slow.
