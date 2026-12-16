#!/usr/bin/env bash
# The API's whole suite, on the API's step alone.
set -u
. .audit-lab/lib.sh
lab_step api-whole-suite - packages/api timeout -k 15 2400 npx vitest run
