#!/usr/bin/env bash
# What the last commit's tests hold: the two files whole, then with one thing taken out at a time.
source "$(dirname "$0")/../lab.sh"
timed suites_db || exit 1
cd "$GITHUB_WORKSPACE/packages/api" && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD node "$LAB/last.mjs"
