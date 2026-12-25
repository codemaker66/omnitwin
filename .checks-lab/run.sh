#!/usr/bin/env bash
# A review email whose text is still being made is waited for when the API closes: types, lint, the two suites of the review loop on
# PostgreSQL, the same case without the mend, and the fast check the project asks for.
set -uo pipefail
OUT="$PWD/lab-out"; LAB="$PWD/.checks-lab"; API="$PWD/packages/api"; S=src/__tests__; bad=0; busy=(); STARTED=$(date +%s)
IMAGE=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
export PGPASSWORD=postgres
since() { echo $(( $(date +%s) - STARTED )); }
docker run -d --init --name pg-55477 -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55477:5432 "$IMAGE" > /dev/null || exit 9
timeout 120 bash -c 'until docker exec pg-55477 pg_isready -h 127.0.0.1 -U postgres > /dev/null 2>&1; do sleep 1; done' || exit 9
psql -q --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 -c "CREATE DATABASE venviewer_platform_test" || exit 9
export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
cp "$LAB/migrate.mjs" "$API/lab-migrate.mjs"; (cd "$API" && node lab-migrate.mjs) || exit 9; rm "$API/lab-migrate.mjs"
echo "LAB database ready after $(since) s"
tests() { # tests <name> <green|red|only> <case text|...> -- <vitest arguments>
  local name=$1 want=$2; shift 2; local texts=()
  while [ "$1" != -- ]; do texts+=("$1"); shift; done; shift
  (cd "$API" && timeout 600 pnpm exec vitest run --reporter=default --reporter=json --outputFile="$OUT/$name.json" "$@") > "$OUT/$name.log" 2>&1
  node "$LAB/read-report.mjs" "$OUT/$name.json" "$name" "$want" "${texts[@]}" || { bad=1; tail -30 "$OUT/$name.log" | sed "s/^/LAB   log: /"; }
}
command_ok() { local name=$1; shift; "$@" > "$OUT/$name.log" 2>&1; local code=$?; echo "LAB $name: exit $code after $(since) s"; [ $code -eq 0 ] || { bad=1; tail -40 "$OUT/$name.log" | sed 's/^/LAB   /'; }; }
F=$API/src/routes/configuration-reviews.ts; SUITE=$S/configuration-review-email-failure-postgres.test.ts
CASE="a review email whose text is still being made is waited for"

tests suites green -- $SUITE $S/configuration-review-loop-postgres.test.ts
# The new case again and again beside processes that keep the machine busy: it waits by name, so a slow one must not turn red.
for i in 1 2 3; do (while :; do :; done) & busy+=($!); done
for i in 1 2 3 4 5; do tests "busy-$i" only 1 -- $SUITE -t "$CASE"; done
kill "${busy[@]}"
cp "$F" "$OUT/kept.ts"
node -e 'const fs=require("fs");const [f]=process.argv.slice(1);const t=fs.readFileSync(f,"utf8");const a="void keptUntilClosed(Promise.resolve(payload)";if(t.split(a).length!==2){console.log("LAB PLANT NOT PLACED");process.exit(1)}fs.writeFileSync(f,t.replace(a,"void (<T>(work: T): T => work)(Promise.resolve(payload)"));' "$F" || bad=1
tests without-the-mend red "$CASE" -- $SUITE
cp "$OUT/kept.ts" "$F"; rm "$OUT/kept.ts"; git status --short -- packages/api/src | sed 's/^/LAB left changed: /'
CHECK_SECONDS=900 command_ok check bash scripts/check.sh; tail -14 "$OUT/check.log" | sed 's/^/LAB   /'
echo "LAB PART $1: $([ "$bad" -eq 0 ] && echo GREEN || echo RED) after $(since) s"
exit "$bad"
