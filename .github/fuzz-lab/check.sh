#!/usr/bin/env bash
set -uo pipefail
mkdir -p out
pnpm --filter @omnitwin/api typecheck > out/types.txt 2>&1; echo "types: exit $?"
pnpm --filter @omnitwin/types typecheck > out/types-types.txt 2>&1; echo "types package types: exit $?"
(cd packages/api && node --max-old-space-size=8192 node_modules/eslint/bin/eslint.js src/) > out/lint.txt 2>&1; echo "lint: exit $?"
pnpm --filter @omnitwin/types lint > out/lint-types.txt 2>&1; echo "types lint: exit $?"
(cd packages/api && pnpm exec vitest run src/__tests__/journeys-stack-target.test.ts src/__tests__/journeys-stack-lock.test.ts src/__tests__/fuzz-target.test.ts) > out/tests.txt 2>&1; echo "tests: exit $?"
bash .github/fuzz-lab/seal.sh check out
