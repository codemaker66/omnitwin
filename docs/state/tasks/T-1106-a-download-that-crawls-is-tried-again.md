# T-1106: a download of the code that crawls is given up and tried again

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: hours. Dependencies: none. No product code, no migration, no graphics card.
- Source: CI's own data. On 26 December 2026 the job that applies a release's migrations stood for ten minutes in the download of the
  code, with [T-1082](T-1082-a-download-that-goes-silent-is-given-up.md)'s limit in force: a guard that did not do what it is there for.

## What was wrong

Every job starts by fetching the code: 0.7 GB, 8 seconds on a good line. Since 25 December one such download in about five hundred has not
come through. The job stood in its first step, nothing said why, and something else ended it after 8 to 45 minutes: its own limit, somebody who
started the run again, or the next landing. Of the 20,421 downloads of the three weeks before not one had stood for good.

Until the afternoon of 29 December there were twenty-six: seven on the 25th, the day T-1082 is about, and nineteen since. Those nineteen cost:

- **Releases.** "Apply DB migrations" of run 51954637302 stood until its limit. That release had no migration to apply; one that has would
  stand still halfway.
- **Master, four times.** Runs 51997182476, 52336103802, 52342317451 and 52355081295 ended without a green although no test had found
  anything wrong. The last three came in one afternoon, and what had landed could not be deployed until a new run had passed: those began
  14, 18 and 26 minutes later.
- **Pull requests, five times.** #852, #859, #867, #871 and one of the 26th had to be run again with nothing wrong in them.
- The other nine were trials on side branches.

**These downloads crawl.** The files do come, at a few hundred kilobytes a second instead of a hundred megabytes. T-1082 took them for
silent, and told git to give up below 1 KB a second for three minutes: a crawl is three hundred times quicker than that and went on. Two of
ours were never ended by anybody. They had everything after 38 and 42 minutes, which makes about 0.3 MB a second, and the same two machines then
loaded the packages of the same job at 183 and 233 MB a second. So it is the one connection to GitHub, not the machine and not our work on it.

Others have measured what our logs do not show, on GitHub's own machines and in the same days:

- [k2b-dev/cloud](https://github.com/k2b-dev/cloud/pull/7182) wrote the connection down second by second: parts of the answer are lost on
  the way from GitHub and sent again, and the rest drips. It hits single connections. The next one, from the same machine, is usually quick.
- [autobutler-org/quark](https://github.com/autobutler-org/quark/pull/5782): 130 to 315 KB a second on the first connection, then all 47 MB in
  two seconds on the second.
- [antifailure](https://github.com/antifailure/antifailure/pull/1363): 9 of 6,119 downloads, at about 300 KB a second.
  [corosolto/client](https://github.com/corosolto/client/pull/1944): 33 of 19,027.
- [doctor-school/ds-platform](https://github.com/doctor-school/ds-platform/pull/5166) downloads as much as we do, had the same limit as we,
  and saw it let a crawl pass until the job's own limit.

The first report found is of 18 December. Why GitHub's connections lose so much since then is GitHub's to find.

## What changes

Two numbers, in the seven workflows that fetch the code: git gives up a download that stays **below 1 MB a second for a minute**
(`GIT_HTTP_LOW_SPEED_LIMIT: 1000000`, `GIT_HTTP_LOW_SPEED_TIME: 60`; they were 1000 and 180). GitHub's checkout action then waits 10 to 20
seconds and fetches again over a new connection, up to three times in all. A crawl costs a job a minute and a quarter, and the log says what
happened: "Operation too slow", then "Waiting … seconds before trying again".

- **Why 1 MB.** Three times what the quickest crawl brings, and half of what the slowest of the 20,421 good downloads brought.
- **Why a minute.** A good download is over by then, however long GitHub takes to begin. With 20 seconds
  [another project](https://github.com/jongleberry/no-mistakes/issues/10692) lost all three tries of a job inside one bad minute and a half.
- **No job needs a longer limit.** Each has at least 400 seconds already, and two that are given up take 160.

## Held by

`.github/scripts/silent-downloads.test.mjs`: every workflow that fetches the code gives both settings, between 0.5 and 2 MB a second and between
45 and 90 seconds, and each of its jobs has time for three tries. A real git, with the limit that `ci.yml` gives, gives up a server that never
answers and one that sends 350 KB a second without a pause, and goes on with one that sends 4 MB.

## Checked

- **GitHub's own checkout action, our own code, on GitHub's machines** (29 December), with the line to GitHub held slow or cut on purpose:

  | The line | The settings | What came of it |
  | --- | --- | --- |
  | 350 KB a second | as before | not given up; 125 MB had come when the trial's own limit of six minutes ended it. The log ends like those of the real ones |
  | the same, for 75 seconds | new | given up after 60 seconds, tried again 15 seconds later: 667 MB in 9 seconds |
  | cut off after 100 MB, for 80 seconds | new | given up after 66 seconds, tried again 14 seconds later: 726 MB in 10 seconds |
  | 350 KB a second for as long as it takes | new | three tries, then the job fails after 3 minutes 36 seconds, and its log says why |
  | nothing done to it, four times | new | 643 to 726 MB in 7 to 8 seconds, never more than 2 seconds below 1 MB a second |

- **All of `.github`'s own tests**, on a hosted machine: 555 of the release gate, 204 of the scripts and 31 in Python, and `check.sh`.
- **Twelve mistakes, planted on purpose**, were each noticed by name: the old number in one workflow, the old time in another, twenty seconds, a
  limit that lets the quickest crawl pass, one that ends a line that is only slow, a setting that is missing or stands in a comment, a job
  without time for three tries, a job without a limit, a test server that never lets anything come.
- **The new test is steady**: 48 runs, twelve at a time on four processors, none red.

## Left as it is

- **A download slower than 1 MB a second in all three tries** fails its job after three to four minutes. Before, it could still have come
  through late, in jobs with 11 minutes to spare. None has been seen.
- **Between 1 and 2 MB a second** a download is left alone and takes up to 11 minutes, more than some jobs have. None has been seen either.
- **Two jobs check out a part only** ("Test (API required suites)" and "Browser release gate"). Git then brings the files themselves in a second
  download, which GitHub's action does not try again. They are small enough to come through in seconds even at a crawl; a line that dies there
  fails the job, as before.
- **Most jobs do not need most of it.** 651 of the MB are the site's pictures and films, which lint, types, the API's tests and others never
  open. Leaving them out would spare each of those jobs some seconds and GitHub's line most of the traffic. It is a change of its own: a checkout
  of a part has the second download that is not tried again.
- A first version of this task ended such a download from outside, with a watcher beside each job, and never reached a pull request. It took these
  downloads for ones that had not begun, and would have left a crawl alone.
- The build that Railway makes of the API, and Vercel's of the site, fetch the code themselves, in their own way.
