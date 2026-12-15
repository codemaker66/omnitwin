#!/usr/bin/env bash
# Quarters 1 and 2 of the API's whole suite, as the pull request's checks divide it: the platform database is not
# named, as there, and the suites that want a database of their own skip. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step api-quarter-1 - packages/api env -u VENVIEWER_PLATFORM_TEST_DATABASE_URL timeout -k 15 1500 npx vitest run --shard=1/4
lab_step api-quarter-2 - packages/api env -u VENVIEWER_PLATFORM_TEST_DATABASE_URL timeout -k 15 1500 npx vitest run --shard=2/4
