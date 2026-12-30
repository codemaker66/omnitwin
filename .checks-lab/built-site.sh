#!/usr/bin/env bash
# CI's job "Build": every package is built, and the three tests that read the built site run on it (the sizes of its scripts, what lies in which of them, words that were retired).
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
VITE_CLERK_PUBLISHABLE_KEY=$(grep -m1 -oE 'VITE_CLERK_PUBLISHABLE_KEY: [A-Za-z0-9_]+' .github/workflows/ci.yml | sed 's/.*: //')
export VITE_CLERK_PUBLISHABLE_KEY
pnpm build || exit 1
REQUIRE_WEB_DIST=1 pnpm --filter @omnitwin/web exec vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts
