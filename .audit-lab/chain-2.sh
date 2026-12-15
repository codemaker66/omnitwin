#!/usr/bin/env bash
# The API's whole suite as the pull request's checks run it, in one go. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step api-whole-suite - packages/api timeout -k 15 2400 npx vitest run
