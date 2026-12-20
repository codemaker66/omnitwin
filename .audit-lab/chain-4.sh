#!/usr/bin/env bash
# The sales desks merged with the default branch, chain 4: the second half of the whole web suite, as CI's web job
# runs it, and the web package's own lint command whole. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
