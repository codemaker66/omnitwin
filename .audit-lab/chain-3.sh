#!/usr/bin/env bash
# The repository's own search for one package reading the other: three ways the file of note places could stop
# running both packages' jobs when it changes. Each should fail the search's tests.
set -u
. .audit-lab/lib.sh
for fault in fixture-missing-from-the-full-scope-list reader-missing-from-the-known-reads fixture-sentence-names-an-api-path; do
  lab_step "scope-tests-with-$fault" "$fault" . node --test .github/scripts/package-scope.test.mjs
done
