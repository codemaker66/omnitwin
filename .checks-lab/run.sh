#!/usr/bin/env bash
# T-1057, the two tests that the first whole run turned red: the counts an enquiry gives back, and the slim fonts' own.
set -uo pipefail
OUT="$PWD/lab-out"; LAB="$PWD/.checks-lab"; bad=0
IMAGE=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
export PGPASSWORD=postgres VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
docker run -d --init --name pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55476:5432 "$IMAGE" > /dev/null || exit 9
timeout 120 bash -c 'until docker exec pg pg_isready -h 127.0.0.1 -U postgres > /dev/null 2>&1; do sleep 1; done' || exit 9
psql -q --host=127.0.0.1 --port=55476 --username=postgres --dbname=postgres --set=ON_ERROR_STOP=1 -c "CREATE DATABASE venviewer_route_atomicity_test" || exit 9

tests() { # tests <package> <name> <green|red|only> <case text|...> -- <vitest arguments>
  local package=$1 name=$2 want=$3; shift 3; local texts=()
  while [ "$1" != -- ]; do texts+=("$1"); shift; done; shift
  (cd "packages/$package" && timeout 600 pnpm exec vitest run --reporter=default --reporter=json --outputFile="$OUT/$name.json" "$@") > "$OUT/$name.log" 2>&1
  node "$LAB/read-report.mjs" "$OUT/$name.json" "$name" "$want" "${texts[@]}" || { bad=1; tail -40 "$OUT/$name.log" | sed "s/^/LAB   log: /"; }
}
command_ok() { local name=$1; shift; "$@" > "$OUT/$name.log" 2>&1; local code=$?; echo "LAB $name: exit $code"; [ $code -eq 0 ] || { bad=1; tail -40 "$OUT/$name.log" | sed 's/^/LAB   /'; }; }

EVENING=src/__tests__/public-enquiry-open-evening-postgres.test.ts; ROUTE=packages/api/src/routes/public-enquiries.ts
tests api evening green -- $EVENING
# Counts that are not given back when the write fails: both cases must turn red, and no other.
cp $ROUTE "$OUT/kept"
node -e 'const fs=require("fs");const f=process.argv[1];const t=fs.readFileSync(f,"utf8");const a="    }).catch((error: unknown) => {\n      giveBack();\n";if(t.split(a).length!==2){console.log("LAB PLANT NOT PLACED");process.exit(1)}fs.writeFileSync(f,t.replace(a,()=>"    }).catch((error: unknown) => {\n"));' $ROUTE || bad=1
tests api kept-counts red "counts of an enquiry with a character that cannot be stored" "counts of an enquiry the database failed to write" -- $EVENING
cp "$OUT/kept" $ROUTE; rm "$OUT/kept"
tests web fonts green -- src/__tests__/self-hosted-slim-fonts.test.ts
command_ok lint-api bash -c "cd packages/api && pnpm exec eslint $EVENING"
command_ok lint-web bash -c "cd packages/web && pnpm exec eslint src/test/fuzz/seeded.ts"
command_ok types-api pnpm --filter @omnitwin/api run typecheck
exit $bad
