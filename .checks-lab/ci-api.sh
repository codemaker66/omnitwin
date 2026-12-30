#!/usr/bin/env bash
# One of the three machines of CI's job "Test (API)": the same script, with the addresses and the image read from ci.yml,
# then CI's own check that no database suite skipped itself.
#   bash .checks-lab/ci-api.sh 1|2|3
set -euo pipefail
job=$1; reports=packages/api/.test-results/api-vitest
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:55476/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
echo "databases named: $(env | grep -cE '^VENVIEWER_')"
image=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
rm -rf "$reports"; mkdir -p "$reports"
code=0
node .github/scripts/lanes.mjs --lanes 4 --job "$job/3" --image "$image" --databases-from VENVIEWER_ --port 55476 --minutes 15 --logs "$LAB_OUT/api-$job" \
  --merge-reports "$reports/report-{lane}.json" \
  -- pnpm --filter @omnitwin/api run test '--shard={shard}' --reporter=default --reporter=json '--outputFile=.test-results/api-vitest/report-{lane}.json' || code=$?
cp "$reports/report.json" "$LAB_OUT/api-$job.json" || true
pnpm --filter @omnitwin/api exec tsx src/scripts/check-required-postgres-suites.ts --shard "$job/3" --receipt .test-results/api-vitest/required-suites.json .test-results/api-vitest/report.json || code=$?
cp "$reports/required-suites.json" "$LAB_OUT/api-$job-required.json" || true
exit "$code"
