set -uo pipefail
. .checks-lab/lanes.sh
timed() { local name="$1" s=$SECONDS code; shift; "$@" > "$OUT/$name.log" 2>&1; code=$?; say "$name: $((SECONDS - s)) s, exit $code"; return 0; }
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
browser() {
  export CI=true E2E_CAPTURE_CACHE_DIR=/tmp/captures
  pnpm --filter @omnitwin/web e2e:stage-captures > "$OUT/stage.log" 2>&1
  pnpm --filter @omnitwin/web exec playwright install --with-deps chromium > "$OUT/install.log" 2>&1
  cd packages/web; local PW="xvfb-run --auto-servernum pnpm exec playwright test --update-snapshots=none --retries=0"
  cases() { node -e 'const r=JSON.parse(require("fs").readFileSync("playwright-report/results.json"));const o={};const w=(s,f)=>{for(const x of s.specs??[])for(const t of x.tests){const k=x.file??f;(o[k]??=[]).push(t.results.reduce((a,y)=>a+y.duration,0)/1000+(t.status==="expected"?"":"!"))}for(const c of s.suites??[])w(c,c.file??f)};for(const s of r.suites)w(s,s.file);for(const [f,l] of Object.entries(o))console.log("LAB    "+f+": "+l.join(" "))' | tee -a "$OUT/lab.txt"; cp playwright-report/results.json "$OUT/$1.json" 2>/dev/null; }
  E2E_WARM_UP=1 timed browser-dev-server $PW editor-interactions.spec.ts plan-event-kind.spec.ts navigation.spec.ts; cases browser-dev-server
  NODE_ENV=development VITE_CLERK_PUBLISHABLE_KEY= timed build-development node node_modules/vite/bin/vite.js build --mode development --minify false; du -sh dist | sed 's/^/LAB    /'
  E2E_WEB_SERVER=preview timed browser-built $PW editor-interactions.spec.ts plan-event-kind.spec.ts navigation.spec.ts; cases browser-built
  local DOM="hallkeeper.spec.ts accessibility-route-audit.spec.ts proposals-desk.spec.ts button-action-audit.spec.ts dashboard-state-visual-performance.spec.ts keyboard-focus-performance.spec.ts"
  E2E_WARM_UP=1 timed pages-one-worker $PW $DOM; cases pages-one-worker
  E2E_WARM_UP=1 timed pages-four-workers $PW --workers=4 $DOM; cases pages-four-workers
  cd ../..
}
case "$1" in
  api-a) api 1 4 8 ;; api-b) api 5 8 8 ;; gates) gates 4 ;; lint) lint ;; web) web ;; browser) browser ;; *) echo "no such part: $1"; exit 2 ;;
esac
echo; grep '^LAB' "$OUT/lab.txt" | tee -a "$GITHUB_STEP_SUMMARY" >/dev/null; rm -f "$OUT"/env-*.sh
