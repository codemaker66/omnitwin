#!/usr/bin/env bash
# House checks lab: gives one older test file 180 s for each case instead of 30, in this measuring copy only: PostgreSQL records the
# plan of a statement that ends, never of one cut off.
set -eu
F=packages/api/src/__tests__/people-erasure-postgres.test.ts
[ "$(grep -c '{ timeout: 30_000 }' "$F")" = 1 ] || { echo "the limit is not where it was"; exit 1; }
sed -i 's/{ timeout: 30_000 }/{ timeout: 180_000 }/' "$F"; grep -n 'timeout: 180_000' "$F" | cut -c1-120
