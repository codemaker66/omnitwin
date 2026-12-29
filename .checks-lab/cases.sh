#!/usr/bin/env bash
# The browser cases of two shards, on the app as it was before the change, with the recorder in every page.
# cases.sh <first shard> <second shard>. Whether a case passes does not matter here (the recorder costs it time): it only has to open its pages.
set -u
WEB=$(pwd)/packages/web; HERE=$(pwd)/.checks-lab; BUILT=$WEB/node_modules/.cache/built-for-cases; LIST=/tmp/not-cpu-tests.txt
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true
test -f packages/web/src/stores/rail-drop-store.ts || { echo "not the code before the change"; exit 1; }
# The app of before reads names of the shared types that the change takes out: their build must be the one of before as well.
pnpm --filter @omnitwin/types build || exit 1
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > $LIST
(cd packages/web && { pnpm run e2e:stage-captures || { sleep 20; pnpm run e2e:stage-captures; }; }) || exit 1
(cd packages/web && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) || exit 1
rm -rf /tmp/dev-before; cp -r "$BUILT" /tmp/dev-before
node "$HERE/inject.mjs" "$BUILT" 9471 || exit 1
(cd packages/web && { pnpm exec playwright install chromium || { sleep 10; pnpm exec playwright install chromium; }; }) || exit 1
export GITHUB_ENV=/tmp/shares.env; : > $GITHUB_ENV
(cd packages/web && pnpm exec playwright test --list --test-list-invert=$LIST --reporter=../../.github/scripts/e2e-shard-weights.mjs) | tail -n 12
export "$(grep PWTEST_SHARD_WEIGHTS /tmp/shares.env | tail -n 1)"; echo "$PWTEST_SHARD_WEIGHTS"
node "$HERE/collector.mjs" 9471 "$LAB_OUT/corpus" > "$LAB_OUT/collector.log" 2>&1 &
C=$!; sleep 2
for s in "$@"; do
  (cd packages/web && E2E_WEB_SERVER=built E2E_WARM_UP=1 timeout --kill-after=15 1000 xvfb-run --auto-servernum pnpm exec playwright test --test-list-invert=$LIST --shard=$s/8 --update-snapshots=none --retries=0 --timeout=60000 --global-timeout=960000 --reporter=line) > "$LAB_OUT/cases-$s.log" 2>&1
  echo "shard $s ended with $?: $(grep -E '^ +[0-9]+ (passed|failed|flaky|skipped|did not run|interrupted)' "$LAB_OUT/cases-$s.log" | tr -s ' ' | tr '\n' ',')"
done
sleep 3; kill $C; cat "$LAB_OUT/corpus/count.txt"; du -sh "$LAB_OUT/corpus"
rm -rf packages/web/test-results
test "$(wc -l < "$LAB_OUT/corpus/index.txt")" -gt 20
