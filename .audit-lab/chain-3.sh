#!/usr/bin/env bash
# Quarters 3 and 4 of the API's whole suite, as the pull request's checks divide it: the platform database is not
# named, as there, and the suites that want a database of their own skip. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step api-quarter-3 - packages/api env -u VENVIEWER_PLATFORM_TEST_DATABASE_URL timeout -k 15 1500 npx vitest run --shard=3/4
lab_step api-quarter-4 - packages/api env -u VENVIEWER_PLATFORM_TEST_DATABASE_URL timeout -k 15 1500 npx vitest run --shard=4/4
