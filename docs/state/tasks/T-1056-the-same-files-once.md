# T-1056: the same files are not tested twice

- Status: in review, in the pull request that adds this file. It is the third part of T-1056 (checks that answer sooner).
- Impact: 4. Effort: one day. Dependencies: T-1056, whose shares and lanes it is written on. No product code, no migration.
- Source: the owner, 24 December 2026, who asked for the checks to answer much sooner; the release lead's yes to this part, with
  their conditions, the same day.

## What was wrong

A pull request's run tests the commit that GitHub makes by joining it with master. When nothing else lands in between, the landing puts
exactly those files on master, and master's own run then did the same work on the same bytes again: about a hundred minutes of
machine time, on machines that the next pull request was waiting for. Of the 14 landings of 23 and 24 December, 9 were of that kind.

## What changed

On a push to the default branch, the job that decides a run's scope asks one question: has the pull request that brought this commit
tested the very same files, all of them? After a yes only the security audit runs, whose answer is about the world and not about the
files. The run's summary and the name of a step say which run it rests on, and the release goes on from it as from any green run.

A yes takes all of these. Anything else is a no, and every job runs as before:

- **The same files.** Each pull request's run names the tree that it tests, in the name of a step, where GitHub's own list of its jobs has
  it. The checkout of master is held against that.
- **A whole and green run:** the newest for the pull request's last commit, passed at the first attempt, begun within 24 hours, on a branch
  of this repository, with no job left out. The graphics card's job alone may have been left out, and only where neither the pull request
  nor anything new on master asks for the card.
- **Nothing new in the checks themselves, the database, how the product is put live, or what the machines install and keep**, counted
  from the last run of master that passed. Such a landing always gets a run of its own.
- **Master has had a whole run of its own within 24 hours**, so the first landing of a day is always tested again.
- **Nobody asked for the run a second time.** "Re-run" gives a whole one.

GitHub not answering, or answering something unexpected, is a no as well.

## Held by

- `.github/scripts/tested-before.test.mjs`: one landing that is a yes, and then each condition broken by itself, on answers of GitHub's
  own shape and on real commits in a one-commit checkout.
- `.github/scripts/record-only-scope.test.mjs` holds the workflow: every job but the audit reads the answer, the required Test passes on
  exactly one decision at a time, and a job that was left out for any other reason is a failure.
- `.github/scripts/ci-health.test.mjs`: the weekly look counts the landings that were not tested again, and never as somebody's wait.

## Checked

- On a hosted machine, on the very tree of this change (the pull request names the run): all of `.github`'s own tests, and 56 faults put
  in one at a time, 44 in the rule and 12 in the workflow. Two of them had slipped through before and are held now: a folder quietly
  leaving the list of what always gets a whole run, and the scope job losing its right to read GitHub's runs, after which every
  landing would have been tested twice again with nobody the wiser.
- GitHub gives the name of a step back with the tree filled in (run 51654595096).
- The rule was asked about each of the 278 landings of 2 to 24 December as they came: 58 would have rested on their pull request's run,
  which is 6,650 minutes of machine time. The others would have run in full: 73 changed the checks themselves, 65 had something
  else land in between, 31 had taken a short path, 18 changed the database, the way it is put live or what is installed, 13 had passed only
  at a later attempt, and 20 for the smaller reasons.
