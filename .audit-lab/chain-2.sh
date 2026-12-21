#!/usr/bin/env bash
# The whole web suite, second half; and the repository's tooling tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
