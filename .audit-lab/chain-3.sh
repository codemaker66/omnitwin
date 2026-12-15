#!/usr/bin/env bash
# Every web test file on the change: the store, the co-editing and live tests, the replay and time machine,
# the contract with the API, the sender, and the tests that walk the source.
set -u
. .audit-lab/lib.sh
lab_step web-suite - packages/web npx vitest run
