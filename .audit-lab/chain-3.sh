#!/usr/bin/env bash
# The sales desks merged with the default branch, chain 3: the first half of the whole web suite, as CI's web job
# runs it, and the web typecheck. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step web-suite-first-half - . pnpm --filter @omnitwin/web run test --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
