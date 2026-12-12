# T-868: faster CI and the rule edits that go with it

- Status: the first part is done; the second part is in review (below)
- Impact: 4. Effort: 3 days. Dependencies: none.
- Source: the founder's request of 10 December 2026 to find why a requested change takes hours, and his choice of the CI and rule fixes from the measurement. On 12 December 2026 he asked for the second part: the review's follow-ups and a shorter full run.

## What shipped

- #574, merged 11 December 2026 as ebf628e9e. The required Test check runs as four parallel jobs, and a job named Test passes only when all four did. A pull request that changes nothing but the record files skips every other job. Its own run took 17.4 minutes; the 166 pull-request runs of the week before took a median of 32.8.
- #577, merged 11 December 2026 as 6d823731c. A quick or local-only change stays local. Small changes take a short path. Each task keeps one record file. Routine work runs at high effort.
- #579, merged 11 December 2026 as e96a81e2b. This file: the first pull request of records alone.

## The second part: the review's follow-ups and a shorter full run (in review)

Where the time went, measured on master's run 48903715857 (17.6 minutes):

- The API's Vitest was one job of 17.4 minutes. Its 458 test files ran one after another, and their tests took four and a half minutes of that; the rest was the start of each file.
- The four browser shards took 5.4, 13.1, 14.6 and 10.2 minutes, and the release gate another minute after the slowest. Playwright cuts the cases into shards by count, and the slow cases sit together.

What the pull request changes:

- The API's Vitest runs in four shards, each a job with its own PostgreSQL service. Each shard checks the required PostgreSQL suites in its own report, and a new job requires every one of them to have run every test in exactly one shard.
- The browser cases run in eight shards, each given a share of the cases that makes the eight take about the same time. The browser release gate still requires every case that needs no GPU from the shards, each once. On the measured times the slowest shard holds 289 seconds of cases, where the slowest of four held 784.
- The browser shards start once the gate tooling has passed, and the dependency audit no longer installs packages it does not read. With those two a full run fits the hosted runners that may run at once.
- The release review's follow-ups on #574: the records-only path is taken only for a pull request into the default branch; a tooling test fails when code or config outside `docs/` starts to name the record files; and the comments it asked to be reworded are reworded.

## Checked

- A failed scope job fails Test and the browser release gate: #576 (closed without merging), run 48643507232.
- The release review of #574 found no blocker. It tried 33 adversarial commits and 13 planted faults against the fast path, and each failed closed.
- #574's own run: 48642458705.
- The second part, before its first run: master's report of the whole API suite, cut as Vitest would cut it into four, passes the shard check in each part and the check across them (95 suites: 20, 23, 23 and 29), and the check across them refuses when one part's receipt is missing. Playwright's own listing of the eight weighted shards holds all 445 cases, each once.

## Notes

- 11 December 2026: this file is the first pull request of records alone (#579).
- 11 December 2026, the fast path's first live run: run 48846922034 on that pull request finished in 35 seconds. The scope job found `.github` unchanged from its base, the rule found one changed file and called it records only, and the committed-source policy accepted the head. `Test` passed on that decision. Every other job was skipped, the GPU check among them, and all six required checks were satisfied.
- 12 December 2026: a full run uses every hosted runner that may run at once, so the number of shards is the limit on a shorter run, not the tests. More API or browser shards than this make other jobs wait for a runner.

## Open

- Whether a pull request that touches only the web app, or only the API, should skip the other's jobs. It needs a second scope decision that both Test and the browser release gate would have to honour, so it is left for a pull request of its own.
