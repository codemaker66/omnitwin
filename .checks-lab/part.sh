set -uo pipefail
. .checks-lab/lanes.sh
timed() { local name="${1//\//-}" s=$SECONDS code; shift; "$@" > "$OUT/$name.log" 2>&1; code=$?; say "$name: $((SECONDS - s)) s, exit $code"; return 0; }
totals() { sed -E 's/\x1b\[[0-9;]*m//g' "$1" | grep -E '^ +(Test Files|Tests|Duration) ' | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"; }
api() { # first shard, last shard, of
  local s=$SECONDS i k count=$(($2 - $1 + 1))
  api_environment; say "databases: $(wc -w <<<"$API_DATABASES"), addresses: $(env | grep -c '^VENVIEWER_.*URL=')"
  lanes_up "$count" 55476 venviewer_route_atomicity_test; lane_databases "$count" 55476 $API_DATABASES; say "lanes ready after $((SECONDS - s)) s"
  s=$SECONDS
  for i in $(seq 1 "$count"); do k=$(($1 + i - 1)); mkdir -p "$OUT/api"
    echo "cd '$PWD' && pnpm --filter @omnitwin/api run test --shard=$k/$3 --reporter=default --reporter=json --outputFile='$OUT/api/report-$k.json'" > "$OUT/run-$i.sh"
    ( t=$SECONDS; in_lane "$i" "$OUT/run-$i.sh" > "$OUT/api-$k.log" 2>&1; say "api shard $k/$3: $((SECONDS - t)) s, exit $?" ) &
  done; wait
  say "api $count lanes together: $((SECONDS - s)) s"; for k in $(seq "$1" "$2"); do totals "$OUT/api-$k.log"; done
  free -m | sed 's/^/LAB    /'
}
gates() { # lanes
  local s=$SECONDS i
  lanes_up "$1" 55477 venviewer_platform_test; lane_databases "$1" 55477 venviewer_event_access_test venviewer_integration_test; say "lanes ready after $((SECONDS - s)) s"
  export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
  export VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_event_access_test
  export VENVIEWER_INTEGRATION_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_integration_test
  s=$SECONDS
  for i in $(seq 1 "$1"); do
    echo "cd '$PWD' && pnpm --filter @omnitwin/api run test:platform-db --shard $i/$1 || exit 1" > "$OUT/run-$i.sh"
    [ "$i" = "$1" ] && echo "pnpm --filter @omnitwin/api test:event-access-db && pnpm --filter @omnitwin/api test:integration-db || exit 1" >> "$OUT/run-$i.sh"
    ( t=$SECONDS; in_lane "$i" "$OUT/run-$i.sh" > "$OUT/gates-$i.log" 2>&1; say "gates $i/$1: exit $?, $((SECONDS - t)) s" ) &
  done; wait
  say "gates, $1 lanes together: $((SECONDS - s)) s"; for i in $(seq 1 "$1"); do totals "$OUT/gates-$i.log"; done
}
lint() {
  local s=$SECONDS i; export NODE_OPTIONS=--max-old-space-size=6144
  # The web app's files, in path order, cut into four parts of equal bytes; the other packages after them, side by side.
  git ls-files -z packages/web/src packages/web/e2e | xargs -0 stat -c '%s %n' | grep -E '\.(ts|tsx|js|mjs|cjs|jsx)$' | awk '{print $1, substr($0, index($0, $2))}' > "$OUT/web-files.txt"
  awk -v out="$OUT" '{t+=$1; l[NR]=$0; s[NR]=$1} END{for(i=1;i<=NR;i++){c+=s[i]; p=int(4*(c-1)/t)+1; f=l[i]; sub(/^[0-9]+ packages\/web\//,"",f); print f > (out "/web-part-" p)}}' "$OUT/web-files.txt"
  wc -l "$OUT"/web-part-* | sed 's/^/LAB    /'
  for i in 1 2 3 4; do ( t=$SECONDS; cd packages/web && xargs -a "$OUT/web-part-$i" node ./node_modules/eslint/bin/eslint.js --no-warn-ignored > "$OUT/lint-web-$i.log" 2>&1; c=$?; cd ../..; say "lint web part $i/4: $((SECONDS - t)) s, exit $c" ) & done; wait
  say "lint web in four parts: $((SECONDS - s)) s"; s=$SECONDS
  pnpm -r --no-sort --workspace-concurrency=4 --filter '!@omnitwin/web' run lint > "$OUT/lint-rest.log" 2>&1; say "lint the rest side by side: $((SECONDS - s)) s, exit $?"; free -m | sed 's/^/LAB    /'
}
web() {
  cd packages/web; local V="node node_modules/vitest/vitest.mjs run --shard=1/10"
  timed web-as-it-is $V; totals "$OUT/web-as-it-is.log"
  export NODE_COMPILE_CACHE=/tmp/node-compile-cache
  timed web-compile-cache-cold $V; totals "$OUT/web-compile-cache-cold.log"
  timed web-compile-cache-warm $V; totals "$OUT/web-compile-cache-warm.log"; du -sh /tmp/node-compile-cache | sed 's/^/LAB    /'
  timed web-threads $V --pool=threads; totals "$OUT/web-threads.log"
  timed web-five-workers $V --maxWorkers=5; totals "$OUT/web-five-workers.log"
  cd ../..
}
browser_setup() {
  export CI=true E2E_CAPTURE_CACHE_DIR=/tmp/captures
  pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/stage.log" 2>&1
  timed playwright-install pnpm --filter @omnitwin/web exec playwright install --with-deps chromium
  cd packages/web; PW="xvfb-run --auto-servernum pnpm exec playwright test --update-snapshots=none --retries=0"
  export VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck
}
cases() { node -e 'const r=JSON.parse(require("fs").readFileSync("playwright-report/results.json"));const o={};const w=(s,f)=>{for(const x of s.specs??[])for(const t of x.tests){const k=x.file??f;(o[k]??=[]).push((t.results.reduce((a,y)=>a+y.duration,0)/1000).toFixed(1)+(t.status==="expected"?"":"!"))}for(const c of s.suites??[])w(c,c.file??f)};for(const s of r.suites)w(s,s.file);for(const [f,l] of Object.entries(o))console.log("LAB    "+f+": "+l.join(" "))' | tee -a "$OUT/lab.txt"; cp playwright-report/results.json "$OUT/$1.json" 2>/dev/null; }
build_for_cases() { NODE_ENV=development timed build-development node node_modules/vite/bin/vite.js build --mode development --minify false; }
PLANNER="editor-interactions.spec.ts plan-event-kind.spec.ts navigation.spec.ts"
PAGES="hallkeeper.spec.ts accessibility-route-audit.spec.ts proposals-desk.spec.ts keyboard-focus-performance.spec.ts"
browser_built() {
  browser_setup; build_for_cases; export E2E_WEB_SERVER=preview
  timed planner-built $PW $PLANNER; cases planner-built
  timed pages-built-one $PW $PAGES; cases pages-built-one
  timed pages-built-three $PW --workers=3 $PAGES; cases pages-built-three
  cd ../..
}
browser_two() {
  browser_setup
  E2E_WARM_UP=1 timed planner-dev-one $PW editor-interactions.spec.ts; cases planner-dev-one
  E2E_WARM_UP=1 timed planner-dev-two $PW --workers=2 editor-interactions.spec.ts; cases planner-dev-two
  build_for_cases; export E2E_WEB_SERVER=preview
  timed planner-built-one $PW editor-interactions.spec.ts; cases planner-built-one
  timed planner-built-two $PW --workers=2 editor-interactions.spec.ts; cases planner-built-two
  cd ../..
}
whole_app() { # the verify skill's own scripts, as somebody would use them
  pnpm --filter @omnitwin/web exec playwright install --with-deps chromium > "$OUT/install.log" 2>&1
  mkdir -p .claude/skills/verify; cp .checks-lab/whole-app.sh .checks-lab/look.mjs .claude/skills/verify/
  timed whole-app-run bash .claude/skills/verify/whole-app.sh; tail -n 25 "$OUT/whole-app-run.log" | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"
  say "left behind: containers $(docker ps -aq | wc -l), listeners $(ss -ltnH '( sport = :3183 or sport = :3184 or sport = :5183 or sport = :55477 )' | wc -l)"
  bash .claude/skills/verify/whole-app.sh --hold > "$OUT/hold.log" 2>&1 & local hold=$!
  for _ in $(seq 1 150); do grep -q 'Stop it with Ctrl-C' "$OUT/hold.log" && break; sleep 1; done; say "held after ${_} s"
  for one in "manager /dashboard" "hallkeeper /hallkeeper/today" "guest /" "manager /diary"; do timed "look-${one//[ \/]/-}" node .claude/skills/verify/look.mjs $one || true; sed 's/^/LAB    /' "$OUT/look-${one//[ \/]/-}.log" 2>/dev/null | cut -c1-240 | tee -a "$OUT/lab.txt"; done
  cp -r packages/web/test-results/look "$OUT/pictures" 2>/dev/null; kill -TERM "$hold"; wait "$hold"; say "stopped with $?"
  say "left behind: containers $(docker ps -aq | wc -l), listeners $(ss -ltnH '( sport = :3183 or sport = :3184 or sport = :5183 or sport = :55477 )' | wc -l)"
}
shard_mesa() { # workers shard: one of six shards of CI's whole browser list, on the built app and Mesa
  export CI=true E2E_CAPTURE_CACHE_DIR=/tmp/captures VITE_CLERK_PUBLISHABLE_KEY=
  pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/stage.log" 2>&1 & local captures=$!
  (cd packages/web && timed build-for-cases pnpm exec vite build --config e2e/vite.built.config.ts --mode development) & local building=$!
  timed playwright-install pnpm --filter @omnitwin/web exec playwright install --with-deps chromium
  wait "$building"; wait "$captures"; say "ready"; { cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > /tmp/not-cpu.txt; cd packages/web
  E2E_WEB_SERVER=built E2E_WARM_UP=1 timed "mesa-$1-$2" xvfb-run --auto-servernum pnpm exec playwright test --test-list-invert=/tmp/not-cpu.txt --shard="$2/6" --workers="$1" --update-snapshots=none --retries=0
  cases "mesa-$1-$2"; grep -E "^\s+[0-9]+ (passed|failed|flaky|skipped)|^  \[chromium\] ›" "$OUT/mesa-$1-$2.log" | sort -u | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"; cp -r test-results "$OUT/test-results" 2>/dev/null; cd ../..
}
shard_built() { # the whole of CI's browser list, one of eight shards, against the built app; the cases that need a graphics card or the visitor's build left out
  export CI=true E2E_CAPTURE_CACHE_DIR=/tmp/captures VITE_CLERK_PUBLISHABLE_KEY=
  pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/stage.log" 2>&1 & local captures=$!
  (cd packages/web && timed build-for-cases pnpm exec vite build --config e2e/vite.built.config.ts --mode development) & local building=$!
  timed playwright-install pnpm --filter @omnitwin/web exec playwright install --with-deps chromium
  wait "$building"; wait "$captures"; say "ready"
  { cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > /tmp/not-cpu.txt
  cd packages/web; [ -s node_modules/.cache/built-for-cases/index.html ] || { tail -30 "$OUT/build-for-cases.log" | sed 's/^/LAB  /'; exit 1; }
  ls -R node_modules/.cache/built-for-cases/src | sed 's/^/LAB   /' | head -30
  E2E_WEB_SERVER=built E2E_WARM_UP=1 PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27" timed "shard-$1" xvfb-run --auto-servernum pnpm exec playwright test --test-list-invert=/tmp/not-cpu.txt --shard="$1/8" --update-snapshots=none --retries=0
  cases "shard-$1"; grep -E "^\s+[0-9]+ (passed|failed|flaky|skipped)|^  \[chromium\] ›" "$OUT/shard-$1.log" | sort -u | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"; cd ../..
}
open_planner() { # where the planner's opening spends its time, and whether another software renderer draws it sooner
  export CI=true E2E_CAPTURE_CACHE_DIR=/tmp/captures VITE_CLERK_PUBLISHABLE_KEY= E2E_WEB_SERVER=built E2E_WARM_UP=1
  pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/stage.log" 2>&1 & local captures=$!
  (cd packages/web && timed build-for-cases pnpm exec vite build --config e2e/vite.built.config.ts --mode development) & local building=$!
  timed playwright-install pnpm --filter @omnitwin/web exec playwright install --with-deps chromium; wait "$building"; wait "$captures"; cd packages/web
  local one name
  while IFS='|' read -r name one; do [ "$name" = "$1" ] || continue
    export LAB_NAME="$name"; read -r -a pairs <<<"$one"; say "== $name: ${pairs[*]}"
    timed "open-$name" env "${pairs[@]}" xvfb-run --auto-servernum pnpm exec playwright test zz-lab-open.spec.ts --update-snapshots=none --retries=0; grep -a LABOPEN "$OUT/open-$name.log" | sed 's/LABOPEN/LAB  /' | cut -c1-1500 | tee -a "$OUT/lab.txt"
    timed "cases-$name" env "${pairs[@]}" xvfb-run --auto-servernum pnpm exec playwright test editor-interactions.spec.ts --update-snapshots=none --retries=0; cases "cases-$name"
  done <<'LIST'
as-it-is|X=1
mesa-egl|LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe E2E_BROWSER_ARGS=--use-angle=gl-egl
mesa-x|LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe E2E_BROWSER_ARGS=--use-angle=gl
house-gl|E2E_BROWSER_ARGS=--use-gl=angle,--use-angle=gl,--enable-unsafe-swiftshader,--ignore-gpu-blocklist
LIST
  cp /tmp/open-*.cpuprofile "$OUT/"; cd ../..
}
lanes_api() { # job
  api_environment; mkdir -p packages/api/.test-results/api-vitest
  timed "lanes-api-$1" node .github/scripts/lanes.mjs --lanes 4 --job "$1/3" --image "$IMG" --databases-from VENVIEWER_ --port 55476 --logs "$OUT/lanes" --merge-reports 'packages/api/.test-results/api-vitest/report-{lane}.json' \
    -- pnpm --filter @omnitwin/api run test --shard={shard} --reporter=default --reporter=github-actions --reporter=json --outputFile=.test-results/api-vitest/report-{lane}.json
  grep -E "lanes, each|^Shard|^::error" "$OUT/lanes-api-$1.log" | sort -u | cut -c1-300 | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"; for i in 1 2 3 4; do totals "$OUT/lanes/lane-$i.log"; done
  timed "required-$1" pnpm --filter @omnitwin/api exec tsx src/scripts/check-required-postgres-suites.ts --shard "$1/3" --receipt .test-results/api-vitest/required-suites.json .test-results/api-vitest/report.json; tail -2 "$OUT/required-$1.log" | sed 's/^/LAB    /'
  mkdir -p "$OUT/report"; cp packages/api/.test-results/api-vitest/report-*.json packages/api/.test-results/api-vitest/required-suites.json "$OUT/report/"; free -m | sed 's/^/LAB    /'; docker ps -aq | wc -l | sed 's/^/LAB left behind: /'
}
lanes_gates() {
  export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test
  export VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_event_access_test
  export VENVIEWER_INTEGRATION_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_integration_test
  timed lanes-gates node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image "$IMG" --databases-from VENVIEWER_ --port 55477 --logs "$OUT/lanes" \
    --beside "pnpm --filter @omnitwin/api run test:event-access-db" --beside "pnpm --filter @omnitwin/api run test:integration-db" -- pnpm --filter @omnitwin/api run test:platform-db --shard {shard}
  grep -E "lanes, each|passed after|FAILED|^::error" "$OUT/lanes-gates.log" | sort -u | cut -c1-300 | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"; for i in 1 2 3 4 5 6; do totals "$OUT/lanes/lane-$i.log"; done
}
lint_parts() {
  timed lint-in-parts node .github/scripts/lint-in-parts.mjs; sed 's/^/LAB    /' "$OUT/lint-in-parts.log" | cut -c1-250 | head -60 | tee -a "$OUT/lab.txt"
}
lint_same() { # the files today's command lints, and the ones in the parts; then what the rules cost, and the other way of reading the types
  (cd packages/web && timed lint-as-it-is node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js src/ e2e/ --format json --output-file "$OUT/web.json")
  node --input-type=module -e 'import{readFileSync}from"node:fs";import{lintTasks}from"./.github/scripts/lint-in-parts.mjs";const a=JSON.parse(readFileSync("lab-out/web.json")).map(x=>x.filePath.split("/packages/web/")[1]).sort();const b=lintTasks(process.cwd()).filter(t=>t.name.startsWith("packages/web")).flatMap(t=>t.command.slice(4)).sort();const A=new Set(a),B=new Set(b);console.log("LAB    today "+a.length+", in parts "+b.length+"; only today: "+a.filter(x=>!B.has(x)).join(" ")+"; only in parts: "+b.filter(x=>!A.has(x)).join(" "))' | tee -a "$OUT/lab.txt"
  git ls-files packages/web/src/components | grep -E '\.tsx?$' | sed 's#packages/web/##' | awk 'NR%4==0' > "$OUT/quarter"; wc -l < "$OUT/quarter"
  (cd packages/web && TIMING=16 timed lint-quarter-service xargs -a "$OUT/quarter" node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js)
  (cd packages/web && TIMING=16 timed lint-quarter-project xargs -a "$OUT/quarter" node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js --parser-options=projectService:false --parser-options=project:packages/web/tsconfig.json)
  tail -22 "$OUT/lint-quarter-service.log" "$OUT/lint-quarter-project.log" | sed 's/^/LAB    /' | cut -c1-200
}
packages_together() {
  python3 -m pip install -q numpy scipy Pillow pye57 > /dev/null 2>&1
  (timed foundry-1 pnpm --filter @omnitwin/reconstruction-foundry run test --shard=1/2; totals "$OUT/foundry-1.log") & (timed foundry-2 pnpm --filter @omnitwin/reconstruction-foundry run test --shard=2/2; totals "$OUT/foundry-2.log") &
  timed packages-three pnpm -r --no-sort --workspace-concurrency=2 --no-bail --filter '!@omnitwin/api' --filter '!@omnitwin/web' --filter '!@omnitwin/reconstruction-foundry' run test; wait; totals "$OUT/packages-three.log"; sed -E 's/\x1b\[[0-9;]*m//g' "$OUT/packages-three.log" | grep -E "Test Files|      Tests|Duration|FAIL" | cut -c1-200 | sed 's/^/LAB    /' | tee -a "$OUT/lab.txt"
}
check_code() {
  timed types pnpm --filter @omnitwin/web exec tsc -p e2e --noEmit
  timed lint-e2e pnpm --filter @omnitwin/web exec eslint e2e playwright.config.ts
  tail -40 "$OUT/types.log" "$OUT/lint-e2e.log" | sed 's/^/LAB  /'
}
case "$1" in
  mesa-*) IFS=- read -r _ workers shard <<<"$1"; shard_mesa "$workers" "$shard" ;;
  lanes-api-*) lanes_api "${1#lanes-api-}" ;; lanes-gates) lanes_gates ;; lint-parts) lint_parts ;; lint-same) lint_same ;; packages-together) packages_together ;;
  api-a) api 1 4 8 ;; api-b) api 5 8 8 ;; gates) gates 4 ;; lint) lint ;; web) web ;; browser-built) browser_built ;; browser-two) browser_two ;; whole-app) whole_app ;; built-*) shard_built "${1#built-}" ;; code) check_code ;; open-*) open_planner "${1#open-}" ;; *) echo "no such part: $1"; exit 2 ;;
esac
echo; grep '^LAB' "$OUT/lab.txt" | tee -a "$GITHUB_STEP_SUMMARY" >/dev/null; rm -f "$OUT"/env-*.sh
