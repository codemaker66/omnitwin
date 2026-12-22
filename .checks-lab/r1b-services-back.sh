#!/usr/bin/env bash
# Runs the given API test files with the release's own versions of the three services that the erasure's part changes, then puts the checkout back.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "only on a hosted runner"; exit 0; }
git apply --unidiff-zero .checks-lab/r1b-services-back.patch.txt || { echo "the patch does not apply"; exit 0; }
git status --short -- packages
(cd packages/api && node node_modules/vitest/vitest.mjs run "$@" --maxWorkers=1 --reporter=verbose --reporter=json --outputFile.json="$LAB_OUT/r1b-services-back.json"); c=$?
git checkout --quiet -- packages; exit $c
