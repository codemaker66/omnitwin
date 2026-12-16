#!/usr/bin/env bash
# The whole web suite on the change as it now stands, first half, and the repository's tooling tests.
set -u
. .audit-lab/lib.sh
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
