#!/usr/bin/env bash
# The web typecheck, the web package's own lint over all of src and e2e (the one package this change touches), the
# repository's tooling tests, and the first half of the whole web unit suite, as CI splits it (the tests that walk the
# source tree are in it). Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
