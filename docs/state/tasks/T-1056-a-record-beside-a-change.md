# T-1056: a change's own record does not send it the long way round

- Status: in review, in the pull request that adds this file. It is the small first part of T-1056 (checks that answer sooner).
- Impact: 3. Effort: hours. Dependencies: T-868, whose rule this mends. No product code, no migration.
- Source: the owner, 24 December 2026, who asked for the checks to answer much sooner; the release lead's yes to this part the same day.

## What was wrong

A pull request that changes only the web app skips the API's jobs, and one that changes only the API skips the browser's (T-868).
Every task keeps its record in a file of its own, though, and that one file beside the change made the rule run everything. Of the 286
landings from 3 to 24 December, 18 stayed inside one package to the letter, all in the web app. Another 44 changed one package and
nothing else but their own record: 40 the web app, 4 the API.

## What changed

- `.github/scripts/package-scope.mjs` passes over a plain `docs/state/tasks/T-*.md` beside a change. The shared task list, the session
  logs, a folder under the records, a record that is a link or an executable, and every other file still mean a full run.
- A change of records alone is still the record rule's to answer.

## Why nothing goes unseen

- No job that either path skips reads a record. The record rule rests on the same fact: it skips every one of those jobs for a change
  of records alone, and a tooling test searches the tracked code for a line that could read one.
- The one check that does read them, the committed-source policy, runs on both paths: in the browser release gate on the web path and in
  the scope job on the API path.
- A push to master is still run in full.

## Held by

- `.github/scripts/package-scope.test.mjs`: a record beside a web change and beside an API change, before and after it in the list, added,
  changed and deleted; five records that are not plain files and fifteen files that are no task's record, none of them passed over; a
  record alone; and the same on real commits.

## Checked

- All of `.github`'s own tests: 669, of which 667 passed and 2 were skipped, none failed.
- Five faults were put into the rule, one at a time, and the test caught each: a link taken for a record, any record file passed
  over, a badly named path passed over, a record alone taking a short path, and the rule as it was before.
- The rule before and the rule now were both asked about every one of the 286 landings: 224 are run in full as before, and the 44
  above change from a full run to their side's.
- Not proven by its own pull request, which changes `.github` and so runs in full: the first change to the web app that brings
  its record along will be the first to take the short path.

