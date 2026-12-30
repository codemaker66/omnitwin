#!/usr/bin/env bash
# CI's job "E2E CPU" for the shards named, one after another on one machine: the same build, the same shares, the same command.
#   bash .checks-lab/browser-shards.sh 1 2 3 4
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
LIST=/tmp/not-cpu-tests.txt; export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true GITHUB_ACTIONS=true
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$LIST"
pnpm --filter @omnitwin/types build || exit 1
pnpm --filter @omnitwin/web e2e:stage-captures || { sleep 20; pnpm --filter @omnitwin/web e2e:stage-captures; } || exit 1
node .github/scripts/side-by-side.mjs \
  "pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development" \
  "pnpm --filter @omnitwin/web exec playwright install chromium" \
  "pnpm --filter @omnitwin/web exec playwright test --list --test-list-invert=$LIST --reporter=../../.github/scripts/e2e-shard-weights.mjs" || exit 1
worst=0
for shard in "$@"; do
  echo "== shard $shard of 8"
  E2E_WEB_SERVER=built E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm --filter @omnitwin/web e2e --test-list-invert="$LIST" --shard="$shard/8" --update-snapshots=none --reporter=list
  code=$?; echo "== shard $shard ended with $code"; [ "$code" -eq 0 ] || { worst=1; mkdir -p "$LAB_OUT/shard-$shard"; cp -r packages/web/test-results "$LAB_OUT/shard-$shard/" 2>/dev/null; }
  rm -rf packages/web/test-results packages/web/playwright-report
done
exit "$worst"
