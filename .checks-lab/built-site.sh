#!/usr/bin/env bash
# CI's jobs Build and "E2E built site": the site as a visitor loads it, the tests that read its files, and the case that times its page.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck; code=0
pnpm --filter @omnitwin/types build || exit 1
( cd packages/web && rm -rf dist && NODE_OPTIONS=--max-old-space-size=8192 pnpm build ) || exit 1
echo "files of the site: $(find packages/web/dist -type f | wc -l), bytes: $(find packages/web/dist -type f -printf '%s\n' | awk '{s+=$1} END {print s}')"
( cd packages/web && REQUIRE_WEB_DIST=1 node node_modules/vitest/vitest.mjs run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts src/__tests__/bundle-splitting.test.ts ); r=$?; echo "== tests on the built site ended with $r"; [ "$r" -eq 0 ] || code=1
pnpm --filter @omnitwin/web exec playwright install chromium || exit 1
CI=true GITHUB_ACTIONS=true E2E_WEB_SERVER=preview xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e --test-list=../../.github/gpu/built-site-tests.txt --update-snapshots=none --reporter=list; r=$?; echo "== the case on the built site ended with $r"; [ "$r" -eq 0 ] || code=1
exit "$code"
