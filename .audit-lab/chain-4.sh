#!/usr/bin/env bash
# The API's whole suite on the branch as it goes out, the tests that read the source tree included. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step api-whole-suite - packages/api timeout -k 15 2400 npx vitest run
