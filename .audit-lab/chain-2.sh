#!/usr/bin/env bash
# The second half of the whole web suite, as CI splits it, on the branch merged with the default branch. Exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
