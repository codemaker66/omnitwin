#!/usr/bin/env bash
# The project's own fast check on this branch, with the time a hosted machine needs.
set -uo pipefail
CHECK_SECONDS=1200 bash scripts/check.sh > lab-out/check.log 2>&1; code=$?
tail -40 lab-out/check.log | sed 's/^/LAB /'; exit $code
