#!/usr/bin/env bash
# The web app's whole test script, one share of CI after another.
#   bash .checks-lab/web-shards.sh 1 2 3 4
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
pnpm --filter @omnitwin/types build || exit 1
code=0
for n in "$@"; do echo "== share $n of 4"; pnpm --filter @omnitwin/web run test --shard="$n/4"; r=$?; echo "== share $n ended with $r"; [ "$r" -eq 0 ] || code=1; done
exit "$code"
