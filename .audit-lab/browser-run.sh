#!/usr/bin/env bash
# The repository's own browser cases, with the command, the retries and the one worker of its CI shards. From the root:
#   bash .audit-lab/browser-run.sh <name for its results> <playwright arguments: spec files, or --shard=<n>/8>
# The JSON report and the evidence of failed cases go to $LAB_OUT/browser/<name>/.
set -u
: "${LAB_OUT:?LAB_OUT is not set}"
name="${1:?a name for the results}"; shift
out="$LAB_OUT/browser/$name"; mkdir -p "$out"
rm -rf packages/web/playwright-report packages/web/test-results
runner=(); command -v xvfb-run >/dev/null && runner=(xvfb-run --auto-servernum)
rc=0
E2E_WARM_UP=1 "${runner[@]}" pnpm --filter @omnitwin/web e2e "$@" \
  --test-list-invert=../../.github/gpu/gpu-tests.txt --update-snapshots=none || rc=$?
cp packages/web/playwright-report/results.json "$out/results.json" 2>/dev/null || echo "no JSON report was written"
[ -d packages/web/test-results ] && cp -r packages/web/test-results "$out/evidence" 2>/dev/null
node .audit-lab/browser-outcomes.mjs "$out/results.json" > "$out/outcomes.txt" 2>&1
cat "$out/outcomes.txt"
exit "$rc"
