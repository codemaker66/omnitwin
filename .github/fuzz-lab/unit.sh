#!/usr/bin/env bash
# unit.sh <n>: a third of the API's own tests; the first third also runs the types package's.
set -uo pipefail
mkdir -p out
(cd packages/api && timeout 540 pnpm exec vitest run --exclude src/__tests__/integration.test.ts --shard "$1/3") > out/unit.txt 2>&1; echo "API tests $1/3: exit $?"
[ "$1" = 1 ] && { pnpm --filter @omnitwin/types test > out/types.txt 2>&1; echo "types tests: exit $?"; }
grep -hE "Tests  |Test Files " out/*.txt | sed -E 's/\x1b\[[0-9;]*m//g'
bash .github/fuzz-lab/seal.sh "unit-$1" out
