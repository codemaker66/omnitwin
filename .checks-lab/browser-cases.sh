#!/usr/bin/env bash
# The browser cases in the files named, on the app built the way CI builds it for them.
#   bash .checks-lab/browser-cases.sh <spec file> ...   (paths below packages/web)
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
LIST=/tmp/not-cpu-tests.txt; export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$LIST"
pnpm --filter @omnitwin/types build || exit 1
cd packages/web || exit 1
pnpm run e2e:stage-captures || { sleep 20; pnpm run e2e:stage-captures; } || exit 1
pnpm exec vite build --config e2e/vite.built.config.ts --mode development || exit 1
pnpm exec playwright install chromium || { sleep 10; pnpm exec playwright install chromium; } || exit 1
E2E_WEB_SERVER=built E2E_WARM_UP=1 timeout --kill-after=15 1200 xvfb-run --auto-servernum pnpm exec playwright test "$@" --test-list-invert="$LIST" --update-snapshots=none --reporter=list
code=$?
rm -rf test-results
exit "$code"
