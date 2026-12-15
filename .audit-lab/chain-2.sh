#!/usr/bin/env bash
# Two requests that carry the same changes at once, answered by PostgreSQL and not by a stand-in: two writes held in
# each other's way, many that overlap, and the planner's own sender over the real route. Then the same with a fault in
# the route and one in the sender, and the API's other suites that use the history's route or the server's limiter.
set -u
. .audit-lab/lib.sh
PROBE=src/__tests__/zz-lab-overlapping-requests-postgres.test.ts
overlap() { lab_probe overlapping-requests-postgres.test.ts "packages/api/$PROBE"; lab_step "$@"; }
overlap overlapping-requests - packages/api npx vitest run "$PROBE"
lab_note "planted faults: each step must fail"
overlap written-side-by-side changes-of-one-request-written-side-by-side packages/api npx vitest run "$PROBE"
overlap small-change-goes-first small-change-goes-ahead-of-a-larger-one packages/api npx vitest run "$PROBE" -t "own sender speaks to the route"
lab_note "the API's other suites that use the route or the limiter"
lab_step other-suites - packages/api npx vitest run src/__tests__/api-hot-paths-postgres.test.ts src/__tests__/dietary-retention-postgres.test.ts src/__tests__/guest-save-pace-postgres.test.ts src/__tests__/guest-plan-privacy-postgres.test.ts src/__tests__/public-intake-limits-postgres.test.ts
