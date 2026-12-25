#!/usr/bin/env bash
# A race suite whose writer is held at a statement: whose statements were counted, before and after, and how often a case went red.
set -uo pipefail
PART=$1; OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; API=$PWD/packages/api; S=src/__tests__/plan-save-races-postgres.test.ts; H=src/__tests__/helpers/plan-race.ts; bad=0; mkdir -p "$OUT/kept"
BEFORE=852af2e3d97e39b0c80d4206cf0f52cea8f07f17
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cd "$API"
if [ "$PART" = words ]; then
  pnpm exec eslint $S > "$OUT/lint.log" 2>&1; e=$?; [ $e = 0 ] || { bad=1; tail -20 "$OUT/lint.log" | sed 's/^/LAB   /'; }; echo "LAB lint: $e after ${SECONDS}s"
  pnpm run typecheck > "$OUT/types.log" 2>&1; e=$?; [ $e = 0 ] || { bad=1; tail -20 "$OUT/types.log" | sed 's/^/LAB   /'; }; echo "LAB types: $e after ${SECONDS}s"
  exit $bad
fi
IMAGE=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
export PGPASSWORD=postgres
docker run -d --init --name pg-55477 -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55477:5432 "$IMAGE" > /dev/null || exit 9
timeout 120 bash -c 'until docker exec pg-55477 pg_isready -h 127.0.0.1 -U postgres > /dev/null 2>&1; do sleep 1; done' || exit 9
psql -q --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 -c "CREATE DATABASE venviewer_platform_test" || exit 9
export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
cp "$LAB/migrate.mjs" lab-migrate.mjs; node lab-migrate.mjs || exit 9; rm lab-migrate.mjs
echo "LAB database ready after ${SECONDS}s"
cp $S "$OUT/kept/suite.ts"; cp $H "$OUT/kept/helper.ts"
count() { # count <label> <times> <case>
  LAB_TIMES=$2 timeout 300 pnpm exec vitest run $S -t "$3" > "$OUT/count-$1.log" 2>&1; echo "LAB $1: exit $? after ${SECONDS}s"
  plain "$OUT/count-$1.log" | grep -aE '^LABCOUNT|LAB NOT PLACED|^ *Tests ' | cut -c1-230 | sed 's/^/LAB   /'
}
for side in before after; do
  cp "$OUT/kept/suite.ts" $S; cp "$OUT/kept/helper.ts" $H
  [ $side = after ] || git show "$BEFORE:packages/api/$S" > $S
  python3 "$LAB/spy.py" || exit 9
  count "$side-withdrawal" 100 "a withdrawal, while"; count "$side-approval" 30 "an approval, while"; count "$side-submit" 30 "database a submit"
  # Every statement of a withdrawal, not every third: where the save waits for it, and where it does not.
  [ $side = before ] || LAB_PLACES=yes VENVIEWER_PLAN_SAVE_RUN=whole count "$side-every-place" 20 "a withdrawal, while"
done
cp "$OUT/kept/suite.ts" $S; cp "$OUT/kept/helper.ts" $H; rm -rf "$OUT/kept"
timeout 400 pnpm exec vitest run $S src/__tests__/plan-new-races-postgres.test.ts src/__tests__/plan-save-failures-postgres.test.ts > "$OUT/whole.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
echo "LAB the three suites as they are now: exit $e after ${SECONDS}s"; plain "$OUT/whole.log" | grep -aE '^ *(FAIL|×|Tests |Test Files |AssertionError)' | sort -u | head -20 | sed 's/^/LAB   /'
exit $bad
