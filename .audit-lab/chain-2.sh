#!/usr/bin/env bash
# A deal moved to another stage, the second push, chain 2: the second half of the whole web suite as CI's web job runs
# it, and the repository's tooling tests.
# Clean means: both steps exit 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
