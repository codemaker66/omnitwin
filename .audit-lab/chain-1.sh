#!/usr/bin/env bash
# A deal moved to another stage, the second push, chain 1: the first half of the whole web suite as CI's web job runs
# it, the web typecheck, and the web package's own lint command whole.
# Clean means: all three steps exit 0.
set -u
. .audit-lab/lib.sh
lab_note "the change: every step exits 0"
lab_step web-suite-first-half - . pnpm --filter @omnitwin/web run test --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
