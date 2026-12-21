#!/usr/bin/env bash
# A deal moved to another stage, chain 2: the API typecheck and the API package's own lint command whole; the
# shared types' suites, typecheck and lint; the repository's tooling tests; the whole API suite as CI's API job runs
# it, with the gate on its report, on a PostgreSQL server of its own. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
lab_step types-tests - . pnpm --filter @omnitwin/types test
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint - . pnpm --filter @omnitwin/types lint
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step api-whole - . bash .audit-lab/api-whole.sh
