# T-868: faster CI and the rule edits that go with it

- Status: the first and second parts are done. The release review's follow-ups on the second part are below.
- Impact: 4. Effort: 3 days. Dependencies: none.
- Source: the founder's request of 10 December 2026 to find why a requested change takes hours, and his choice of the CI and rule fixes from the measurement. On 12 December 2026 he asked for the second part: the review's follow-ups and a shorter full run.

## What shipped

- #574, merged 11 December 2026 as ebf628e9e. The required Test check runs as four parallel jobs, and a job named Test passes only when all four did. A pull request that changes nothing but the record files skips every other job. Its own run took 17.4 minutes; the 166 pull-request runs of the week before took a median of 32.8.
- #577, merged 11 December 2026 as 6d823731c. A quick or local-only change stays local. Small changes take a short path. Each task keeps one record file. Routine work runs at high effort.
- #579, merged 11 December 2026 as e96a81e2b. This file: the first pull request of records alone.
- #583, merged 13 December 2026 as 5d08bb04f. The API's Vitest runs in four shards and the browser cases in eight even shards, each set behind a check that its shards together ran every required test exactly once. A full run by itself took 8.7 to 10.9 minutes, against 17.6 before it.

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
- An independent review of the first commit found no way for an untested change to read as passed, and its check of the second found none either. Its smaller points are fixed in the second and third commits: the search for readers of the record files is wider and passes a line by its own words; the web app's shard count and every step-level condition are held by tests; and the check across the API shards can no longer exit having checked nothing. Sixteen faults planted in a copy of the workflow are each noticed by a tooling test.
- The head's own run, 49007290488, was green in 10.9 minutes with the runners to itself. The test steps of browser shards 3, 7 and 8 took 371, 421 and 434 seconds, against 244, 297 and 285 in the second run on the same cases and shares, so a full run by itself takes about 9 to 11 minutes. Runner time was 116.1 minutes.
- The release review passed #583 at that head with no blocker. Over 10,965 layouts of the shard reports, the check across the API shards gave no false pass, and the head's run ran the same 458 test files as master's single job, none twice.
- With the follow-ups, nineteen planted faults are each noticed: the sixteen, a quoted `if` key, a step written in braces, and an upload that only warns when it has no files.

## Notes

- 11 December 2026: this file is the first pull request of records alone (#579).
- 11 December 2026, the fast path's first live run: run 48846922034 on that pull request finished in 35 seconds. The scope job found `.github` unchanged from its base, the rule found one changed file and called it records only, and the committed-source policy accepted the head. `Test` passed on that decision. Every other job was skipped, the GPU check among them, and all six required checks were satisfied.
- 12 December 2026: a full run by itself uses every hosted runner that may run at once. The number of runners, not the tests, now limits a shorter run: more API or browser shards than this make other jobs wait, and two runs in flight make each other's jobs wait.

## Open

- Whether a pull request that touches only the web app, or only the API, should skip the other's jobs. It would not shorten one run, since the browser path sets its length, but it would free runners while several runs are in flight. It needs a second scope decision that both Test and the browser release gate would have to honour, so it is left for a pull request of its own.
