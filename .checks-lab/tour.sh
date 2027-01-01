#!/usr/bin/env bash
# tour.sh : the tour's four browser tests as they were before this change and as they are after it, on the built site, as CI's browser shards play them.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true GITHUB_ACTIONS=true
[ -e packages/types/dist/index.js ] || pnpm --filter @omnitwin/types build || exit 1
pnpm --filter @omnitwin/web e2e:stage-captures || { sleep 20; pnpm --filter @omnitwin/web e2e:stage-captures; } || exit 1
pnpm --filter @omnitwin/web exec playwright install chromium || exit 1
node .checks-lab/tour.mjs
