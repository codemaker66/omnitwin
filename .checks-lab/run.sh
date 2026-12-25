#!/usr/bin/env bash
# The two places where a save has to wait for a withdrawal, each tried many times, before and after: which statement was held there, and did the save wait?
set -uo pipefail
OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; API=$PWD/packages/api; S=src/__tests__/plan-save-races-postgres.test.ts; H=src/__tests__/helpers/plan-race.ts; mkdir -p "$OUT/kept"
BEFORE=852af2e3d97e39b0c80d4206cf0f52cea8f07f17
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cd "$API"
IMAGE=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
export PGPASSWORD=postgres
docker run -d --init --name pg-55477 -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55477:5432 "$IMAGE" > /dev/null || exit 9
timeout 120 bash -c 'until docker exec pg-55477 pg_isready -h 127.0.0.1 -U postgres > /dev/null 2>&1; do sleep 1; done' || exit 9
psql -q --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 -c "CREATE DATABASE venviewer_platform_test" || exit 9
export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
cp "$LAB/migrate.mjs" lab-migrate.mjs; node lab-migrate.mjs || exit 9; rm lab-migrate.mjs
echo "LAB database ready after ${SECONDS}s"
cp $S "$OUT/kept/suite.ts"; cp $H "$OUT/kept/helper.ts"
for side in before after; do
  cp "$OUT/kept/suite.ts" $S; cp "$OUT/kept/helper.ts" $H
  [ $side = after ] || git show "$BEFORE:packages/api/$S" > $S
  python3 "$LAB/spy.py" || exit 9
  # The suite's own limit for a case is for one case.
  sed -i 's/{ timeout: 240_000 }/{ timeout: 900_000 }/' $S
  LAB_ONLY=4,5 LAB_PLACES=yes LAB_TIMES=500 timeout 420 pnpm exec vitest run $S -t "a withdrawal, while" > "$OUT/$side.log" 2>&1; echo "LAB $side: exit $? after ${SECONDS}s"
  plain "$OUT/$side.log" | grep -aE '^LABCOUNT|LAB NOT PLACED|^ *Tests |Error' | cut -c1-230 | head -60 | sed 's/^/LAB   /'
done
rm -rf "$OUT/kept"; exit 0
