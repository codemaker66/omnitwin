#!/usr/bin/env bash
# The whole web suite, first half: the editor store now listens to the sign-in store as it loads, and a failed upload
# leaves a timer, so every file that reaches either through another module counts.
set -u
. .audit-lab/lib.sh
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
