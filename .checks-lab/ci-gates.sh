#!/usr/bin/env bash
# CI's step "Required PostgreSQL gates": the platform gate in four lanes, the event access gate and the integration gate beside them.
set -euo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:55477/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
echo "databases named: $(env | grep -E '^VENVIEWER_' | sed 's/=.*//' | tr '\n' ' ')"
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
code=0
node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image "$image" --databases-from VENVIEWER_ --port 55477 --minutes 15 --logs "$LAB_OUT/gates" \
  --beside "pnpm --filter @omnitwin/api run test:event-access-db" --beside "pnpm --filter @omnitwin/api run test:integration-db" \
  -- pnpm --filter @omnitwin/api run test:platform-db --shard '{shard}' || code=$?
mkdir -p "$LAB_OUT/gate-receipts"; cp -r packages/api/.test-results/*-db "$LAB_OUT/gate-receipts/" || true
exit "$code"
