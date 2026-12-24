#!/usr/bin/env bash
set -uo pipefail
mkdir -p out
pnpm --filter @omnitwin/api typecheck > out/types.txt 2>&1; echo "types: exit $?"
(cd packages/api && pnpm exec eslint src/scripts src/middleware) > out/lint.txt 2>&1; echo "lint: exit $?"
(cd packages/api && pnpm exec vitest run src/__tests__/journeys-stack-target.test.ts src/__tests__/journeys-stack-lock.test.ts) > out/tests.txt 2>&1; echo "tests: exit $?"
bash .github/fuzz-lab/seal.sh check out
