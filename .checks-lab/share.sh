#!/usr/bin/env bash
# bash .checks-lab/share.sh <n> : one of the eight browser shares
set -euo pipefail
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 E2E_WEB_SERVER=built E2E_WARM_UP=1 "$(cat /tmp/shares.txt)"
xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e --test-list-invert=/tmp/not-cpu-tests.txt --shard="$1"/8 --update-snapshots=none --reporter=list
