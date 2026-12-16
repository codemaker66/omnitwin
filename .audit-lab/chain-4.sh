#!/usr/bin/env bash
# The public tour answers the keyboard and keeps what a guest typed: chain 4, the second half of the web suite.
# The Tab loop every dialog shares changed too, so the whole web suite runs, in two halves.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
