#!/usr/bin/env bash
# The API fuzzer, a short run and a long one, with everything it says sealed. The public log has only the counts.
set -uo pipefail
seed=$1; mkdir -p out
timeout 150 pnpm --filter @omnitwin/api fuzz --seed "$seed" --seconds 30 > "out/short-$seed.txt" 2>&1; echo "short run: exit $?"
timeout 330 pnpm --filter @omnitwin/api fuzz --seed "$((seed + 100))" --seconds 160 > "out/long-$seed.txt" 2>&1; echo "long run: exit $?"
cp -r packages/api/.test-results/fuzz-api out/results 2>/dev/null
grep -hE "^\[[0-9]+ s\]|requests to|finds?\.|No new crash|Known and" out/*.txt | sed -E 's# All of it:.*##' | head -30
bash .github/fuzz-lab/seal.sh "api-$seed" out
