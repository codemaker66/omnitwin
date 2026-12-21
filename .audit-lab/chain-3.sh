#!/usr/bin/env bash
# The second half of the whole web unit suite, as CI splits it. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
