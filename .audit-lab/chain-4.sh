#!/usr/bin/env bash
# The whole web suite, second half.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
