#!/usr/bin/env bash
# The setup sheet's link back, chain 3: the second half of the whole web suite, as CI's web job runs it. Exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: the step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
