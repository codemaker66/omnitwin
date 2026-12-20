#!/usr/bin/env bash
# The first half of the whole web suite, as CI splits it, on the branch merged with the default branch. Exits 0.
set -u
. .audit-lab/lib.sh
lab_step repaired-page-cases - packages/web npx vitest run src/__tests__/gangway-review-room.test.tsx
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
