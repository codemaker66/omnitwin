# T-1082: a download of the code that goes silent is given up

- Status: in review, in the pull request that adds this file. It rides with T-1056 (checks that answer sooner), as a commit of its own.
- Impact: 4. Effort: hours. Dependencies: none. No product code, no migration.
- Source: the owner's request of 24 December 2026 to find every flaky fault in CI's own data and mend its cause; five machines that
  stood still in one day, 25 December.

## What was wrong

Nearly every job of ours starts by fetching the code. On 25 December five machines began that and nothing more came: the connection stood, no
byte arrived, and git waited. Git waits for that without an end. Nothing said so, the run looked as if it were still at work, and it
kept its machine until something else ended it:

| The job | Stood still from (UTC) | For | Ended by |
| --- | --- | --- | --- |
| GPU performance | 05:44:37 | 35 min | the job's own limit |
| Test (database gates 2/3) | 07:05:25 | 42 min | the next landing |
| E2E CPU (3/8) | 15:08:20 | 8 min | the next landing |
| Test (database gates 1/3) | 15:25:35 | 22 min | a fresh run, started by hand |
| Journeys | 16:17:18 | 25 min | the job's own limit |

It is new. Of the 20,421 checkouts of the three weeks before, from 3 to 24 December, not one stood still for good: half took 18 seconds,
99 of 100 took less than 43, eight took longer than three minutes, the longest five and a half, and every one ended well. Why GitHub's
answer stops is not known from here; both raw logs that were kept end at the same line, the fetch itself, with git's own download
program still alive when the machine was cleared.

## What changed

- **Git is told when to give up.** Every workflow that fetches the code sets `GIT_HTTP_LOW_SPEED_LIMIT` and `GIT_HTTP_LOW_SPEED_TIME`:
  less than 1 KB a second for three minutes, and git ends the download with an error. GitHub's checkout action then waits 10 to 20
  seconds and fetches again, up to three times in all; it does that for any failed fetch, and only a fetch that never ended was out of
  its reach. Not sooner than three minutes: a shorter time could also end some of those eight that took longer and arrived.
- **Every job has a limit of its own.** Seven had none and could have stood still for six hours, GitHub's own limit: `audit`, `lint`,
  `typecheck`, `build`, `test-packages` and `test-web` in `ci.yml`, and `notify-railway` in `deploy.yml`. Each now has 5 to 20 minutes,
  at least one and a half times the longest it has taken in December. An eighth, `test-db-gates`, gets its limit from T-1056.
- **Every job that fetches the code has time for a second try.** Where the connection is never made, the two settings do not count: git
  gives that up by itself, after five minutes. Three jobs had five minutes in all and have eight now: `test-api-suites` and
  `gate-tooling` in `ci.yml`, and `event-rules`.

## Held by

`.github/scripts/silent-downloads.test.mjs`: every job of every workflow has a limit; every workflow that fetches the code gives both
settings, not less than three minutes, and each of its jobs has time for a second try after either wait; a real git gives up a server
that takes its question and never answers; and the reading itself is tried on a setting in a comment, in one job only, and on a step
only.

## Checked

- **GitHub's own checkout action against a server that goes silent**, on GitHub's own machines, four jobs:

  | The server | Without the change | With it |
  | --- | --- | --- |
  | never answers | still standing when the trial ended it after 5 min, nothing had come | given up after 180 s, fetched again 16 s later, every file there |
  | stops halfway | not tried | given up after 186 s, fetched again 19 s later, every file there |
  | sends 3 KB a second for four and a half minutes | not tried | left alone, every file there |

- All 720 tests of `.github` pass on the whole change as it lands, on a hosted machine and with none left out (run 51815489217). The
  workflow file of that check, which is no part of the change, did not have the settings yet, and the new test named it.
- **GitHub's own second try has been seen to work here**, without this change, where the connection was never made: a job of 18 December
  says "Connection timed out after 300026 milliseconds", then "Waiting 16 seconds before trying again", and had the code 18 seconds
  after that. It is the longest of the eight above.
- What could not be proven here, that GitHub's silence looks the same to git as this server's, came out otherwise: from 26 December on
  downloads stood with these settings in force, for eight to 45 minutes, and git gave up none of them. They are not silent. They crawl, at a
  few hundred KB a second, and 1 KB a second is no limit for that. [T-1106](T-1106-a-download-that-crawls-is-tried-again.md) sets one that is.
