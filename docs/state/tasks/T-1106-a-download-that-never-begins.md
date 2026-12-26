# T-1106: a download of the code that never begins is ended from outside

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: hours. Dependencies: none. No product code, no migration, no graphics card.
- Source: CI's own data. On 26 December 2026 the job that applies a release's migrations stood still for ten minutes before it had the
  code, with [T-1082](T-1082-a-download-that-goes-silent-is-given-up.md)'s limit in force: a guard that did not do what it is there for.

## What was wrong

T-1082 has git give up a download that sends less than 1 KB a second for three minutes, and GitHub's checkout action then fetches again. Two
downloads of 26 December stood still with that in force:

- **"Apply DB migrations"** of run 51954637302 began its download at 13:30:45 UTC and stood there until its own limit of ten minutes ended
  it. That release had no migration to apply, so nothing was missing on the site; one that has would stand still halfway.
- **"E2E CPU (4/8)"** of run 51970475317 began at 15:51:09 UTC and stood for sixteen minutes, until somebody started that pull request's
  checks again by hand. A release waited for them.

With seven of 25 December that makes nine: eight among the 4,389 downloads of CI and the walks since 24 December, and the deploy's. (T-1082
names five of the seven. The same data, read again, holds two more: a walk at 15:22 UTC and "E2E CPU (2/8)" at 16:09.) In the three weeks
before there was none in 20,421.

All nine logs end alike: three programs of git were still there when the machine was cleared (`git`, `git`, `git-remote-https`), and never
`git index-pack`, which git starts when the first files arrive. So none of these downloads had begun. Why, and why git did not see it, is not
known. What it is not:

- **A new version of a tool.** The runner, git, GitHub's checkout action and both machine images are the very ones with which every download
  arrived from 18 to 23 December.
- **Too many of our jobs at once.** Within twenty seconds of eight of the nine, one to three others began in seven cases and fourteen in one;
  of the downloads that went well, half had four beside them and one in ten had fifteen or more.
- **An ordinary silence.** 12,061 questions to GitHub from its own machines had no such answer among them, and every kind of silence that
  could be made up on purpose is given up by git after its three minutes.

## What changes

- **A watcher starts before each checkout**, a few lines of shell beside the job (`WATCH_THE_DOWNLOAD`, the same text in the seven workflows
  that fetch the code). A download that is older than 200 seconds and has brought no file is ended from outside, first asked to end, then,
  ten seconds later, made to. GitHub's checkout action sees a failed download and tries again, as it does for any other, up to three times.
- **It says what it saw.** The log gets a warning that begins "The download of the code had not begun after 200 seconds", then git's
  programs with their state, the connection as the machine sees it, and the last lines of git's own account of the exchange. That is what the
  next such download is to be read by.
- **It never stops a job that would have worked.** It waits longer than git's own limit, leaves a download alone whose files are coming,
  however long that takes, and goes when they are there. Without the program that it looks with it does nothing. The worst that can happen: a
  download whose first file comes only after 200 seconds is ended, and begun again. Six of the 20,421 took longer than that in all.
- **It sees no secret.** It is a plain step without any, before the checkout's own. Git's account leaves out what the files hold
  (`GIT_TRACE_CURL_NO_DATA`) and the key's value, and no line that names a key is printed, whether git or the list of programs says it.

## Held by

`.github/scripts/silent-downloads.test.mjs`: right before every step that fetches the code stands the watcher's step, under the same
condition, with the same text everywhere and not before git's own limit; and the text itself is run on Linux, with seconds in place of its
minutes: against a server that never answers, against a program that stands still itself, beside each of the programs with which git writes
files down and checks them, with a download that is done between two of its looks, where the log cannot be found, and without the program it
looks with. A key, wherever it stands, is not in what it prints.
`record-only-scope.test.mjs` names the step in the scope job.

## Checked

@CHECKED@

## Left as it is

- **Why it happens** is still not known. The warning is there to find out.
- **Three tries need eleven minutes**, 200 seconds and up to twenty more for each. A job with a limit of eight or ten minutes gets through one
  silent try, and through a second only when its own work is short. Two in a row have not been seen.
- **Two jobs check out a part only** ("Test (API required suites)" and "Browser release gate"). Git then brings the files themselves in a second
  download, which GitHub's action does not try again. If that one stands still, the watcher ends it, and the job fails then, not at its limit.
- **What a job downloads later by itself**, such as the commit that it compares with, is not watched: the watcher has gone by then. T-1082's
  limit holds for it.
- The build that Railway makes of the API, and Vercel's of the site, fetch the code themselves, in their own way.
