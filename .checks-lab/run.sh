#!/usr/bin/env bash
# The faster checks joined with what lands before them: .github's own tests, the types and lint of the browser cases, and the cases that the others
# brought or changed, played in the built app as CI's shards play them.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; bad=0; mkdir -p "$OUT"
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
said() { echo "LAB $1: $2 after ${SECONDS}s"; [ "$2" = 0 ] || { bad=1; plain "$3" | tail -40 | cut -c1-260 | sed 's/^/LAB   /'; }; }
( node --test .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/github.log" 2>&1; echo $? > "$OUT/github.exit" ) &
( cd "$WEB"; pnpm exec tsc -p e2e --noEmit > "$OUT/types.log" 2>&1; echo $? > "$OUT/types.exit" ) &
( cd "$WEB"; node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js e2e/ > "$OUT/lint.log" 2>&1; echo $? > "$OUT/lint.exit" ) &
wait
plain "$OUT/github.log" | grep -aE '^# (tests|pass|fail|skipped)' | sed 's/^/LAB   /'
for one in github types lint; do said "$one" "$(cat "$OUT/$one.exit")" "$OUT/$one.log"; done
export E2E_CAPTURE_CACHE_DIR=/tmp/venviewer-e2e-captures-v1 CI=true
pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/captures.log" 2>&1; echo "LAB captures: $? after ${SECONDS}s"
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build.log" 2>&1; said "the built app" $? "$OUT/build.log"
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$RUNNER_TEMP/not-cpu-tests.txt"
pnpm --filter @omnitwin/web exec playwright test --list --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --update-snapshots=none 2>/dev/null | tail -1 | sed 's/^/LAB all CPU cases: /'
E2E_WEB_SERVER=built E2E_WARM_UP=1 PLAYWRIGHT_JSON_OUTPUT_NAME=$OUT/cases.json xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test \
  e2e/day-board.spec.ts e2e/planner-work-survives.spec.ts e2e/public-config-flow.spec.ts e2e/performance.spec.ts e2e/navigation.spec.ts \
  --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --update-snapshots=none --reporter=json > "$OUT/cases.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));let n=0,again=0;const walk=(s)=>{for(const x of s.specs??[])for(const t of x.tests){n+=1;const r=t.results;if(r.length>1)again+=1;if(r.length>1||r.at(-1)?.status!=="passed"||r.at(-1).duration>15000)console.log("LAB  ",r.map((one)=>one.status+" "+one.duration+"ms").join(", "),x.title.slice(0,120),(r[0].error?.message??"").replace(/\x1b\[[0-9;]*m/g,"").split("\n")[0].slice(0,200))}for(const y of s.suites??[])walk(y)};for(const s of j.suites)walk(s);console.log("LAB cases:",n,"played,",again,"needed another try")' "$OUT/cases.json" || tail -30 "$OUT/cases.log" | sed 's/^/LAB   /'
echo "LAB cases ended with $e after ${SECONDS}s"; exit $bad
