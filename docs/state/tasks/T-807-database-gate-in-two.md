# T-807: the database gate runs as two jobs

- Status: done. Live since 22 December 2026 (#741), before the event links (T-704, #436), which add six files to the gate.
- Dependencies: T-868.
- Source: the release lead's and the merges chat's order of 22 December 2026.

## Why

CI's platform database gate runs one list of 80 test files, one after another, against one database. On the default
branch it took 286 s on 22 December 2026, against the 480 s at which it is stopped. Changes waiting to merge add
more files, and a slow runner has already failed a change that had no failing test (T-989).

Only 149 s of the 286 s were tests. The rest was each file loading the app, so what counts is how many files a run
holds.

## What it does

- `run-platform-postgres-tests.ts` takes `--shard <index>/<count>`, and deals its list out in turn. Without it, it
  runs every file, as it did.
- CI runs `Test (database gates 1/2)` and `Test (database gates 2/2)`. Each has a PostgreSQL server of its own: every
  test file accepts one address alone, and two migrations at once on one server can collide over the roles that
  migration 0058 makes. The second also runs the event access gate and the API integration suite.
- Nothing is left out unseen. Each shard fails unless its report shows every file of its shard with no test skipped,
  a test holds the shards to the whole list with no file twice, and another holds the workflow to one job for each
  shard. The required check, Test, still needs both.

## Proof

- On #741's own run (51111979769) the two shards held 40 files each, all 80 once, with 1,290 tests passed and none
  skipped. They took 146 s and 96 s.
