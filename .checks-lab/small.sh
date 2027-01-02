#!/usr/bin/env bash
# small.sh : every type of the repository, lint of the files that change, and the workflow scripts' own tests that read one of them.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
worst=0
pnpm --filter @omnitwin/types build || exit 1
echo "== lint"; tr '\n' '\0' < .checks-lab/changed.txt | NODE_OPTIONS=--max-old-space-size=8192 xargs -0 node_modules/.bin/eslint --max-warnings 0; code=$?; echo "lint ended with $code"; [ "$code" -eq 0 ] || worst=1
echo "== scripts"; node --test .github/scripts/e2e-shard-weights.test.mjs .github/gpu/*.test.mjs; code=$?; echo "scripts ended with $code"; [ "$code" -eq 0 ] || worst=1
echo "== types"; NODE_OPTIONS=--max-old-space-size=8192 pnpm -r --no-bail typecheck; code=$?; echo "types ended with $code"; [ "$code" -eq 0 ] || worst=1
exit $worst
