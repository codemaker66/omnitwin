#!/usr/bin/env bash
# What a browser share needs, as CI's own job makes it: the captures, the app the cases open made into files, Chromium, and the shares by measured time.
set -euo pipefail
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1
stage() { pnpm --filter @omnitwin/web e2e:stage-captures; }
stage || { sleep 20; stage; }
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > /tmp/not-cpu-tests.txt
: > /tmp/shares.txt
GITHUB_ENV=/tmp/shares.txt node .github/scripts/side-by-side.mjs \
  "pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development" \
  "pnpm --filter @omnitwin/web exec playwright install chromium" \
  "pnpm --filter @omnitwin/web exec playwright test --list --test-list-invert=/tmp/not-cpu-tests.txt --reporter=../../.github/scripts/e2e-shard-weights.mjs"
grep -q '^PWTEST_SHARD_WEIGHTS=' /tmp/shares.txt; cat /tmp/shares.txt
