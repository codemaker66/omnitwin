#!/usr/bin/env bash
# The page's first script answers for the page's own files (T-1066): its tests, each piece of it taken out, the built pages, and one case in a real browser.
set -uo pipefail
cd packages/web
V="node node_modules/vitest/vitest.mjs run"; OUT=../../lab-out; bad=0
NEAR="src/__tests__/first-file-fails.test.tsx src/__tests__/route-error-boundary.test.tsx src/__tests__/planner-boot-prefetch.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/startup-guardrails.test.ts src/__tests__/activity-convention.test.ts src/lib/__tests__/home-route-preload-plugin.test.ts src/lib/__tests__/route-documents.test.tsx src/lib/__tests__/planner-intent.test.tsx src/components/editor/__tests__/GuestEnquiryModal.test.tsx src/__tests__/error-boundary.test.tsx src/__tests__/vercel-cache-headers.test.ts"
build() { (cd ../.. && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck pnpm --filter @omnitwin/web build > lab-out/build.log 2>&1); local e=$?; echo "LAB the build ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || { tail -20 $OUT/build.log | sed 's/^/LAB   /'; bad=1; }; }
look() { # the finished pages when their first file fails, in Chromium and in Edge
  build
  node node_modules/vite/bin/vite.js preview --mode development --port 4311 --strictPort > $OUT/preview.log 2>&1 & site=$!
  for _ in $(seq 60); do curl -sf -o /dev/null http://localhost:4311/ && break; sleep 0.5; done
  mkdir -p $OUT/look $OUT/look-edge; node ../../.checks-lab/look.mjs http://localhost:4311 $OUT/look & one=$!; node ../../.checks-lab/look.mjs http://localhost:4311 $OUT/look-edge msedge | sed 's/^LAB look/LAB Edge/' & two=$!
  wait $one || bad=1; wait $two || bad=1
  kill $site
}
case "$1" in
browser-pictures) look ;;
check)
  (cd ../.. && pnpm --filter @omnitwin/web run typecheck > lab-out/types.log 2>&1) & types=$!
  node ./node_modules/eslint/bin/eslint.js $(git diff --name-only --diff-filter=AM --relative origin/master -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts') > $OUT/lint.log 2>&1; l=$?
  FILES=""; for f in $NEAR; do [ -f "$f" ] && FILES="$FILES $f" || echo "LAB no file $f"; done
  for n in 1 2 3; do
    $V --reporter=json --outputFile=$OUT/near-$n.json $FILES > $OUT/near-$n.log 2>&1; e=$?
    node ../../.checks-lab/red.mjs $OUT/near-$n.json /dev/null | sed "s/^/LAB near $n: /"; echo "LAB near $n ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1
  done
  wait $types; t=$?; tail -n 25 $OUT/types.log | sed 's/^/LAB /'; tail -n 25 $OUT/lint.log | sed 's/^/LAB /'; echo "LAB types $t lint $l after ${SECONDS}s"; bad=$((bad + t + l))
  for n in $(node ../../.checks-lab/take-out.mjs list); do
    LINE=$(node ../../.checks-lab/take-out.mjs "$n") || { echo "LAB $n could not be taken out: $LINE"; bad=1; continue; }
    IFS='|' read -r PAGE TEST NAME <<< "$LINE"
    $V --reporter=json --outputFile=$OUT/out-$n.json "$TEST" > $OUT/out-$n.log 2>&1; e=$?
    echo "LAB out $n '$NAME' ended with $e (must not be 0)"; node ../../.checks-lab/red.mjs $OUT/out-$n.json /dev/null | cut -c1-330 | sed "s/^/LAB out $n: /"
    [ $e -ne 0 ] || bad=1
    git show "HEAD:packages/web/$PAGE" > "$PAGE"
  done
  build
  REQUIRE_WEB_DIST=1 $V --reporter=json --outputFile=$OUT/built.json src/__tests__/public-copy-sweep.test.ts > $OUT/built.log 2>&1; e=$?
  node ../../.checks-lab/red.mjs $OUT/built.json /dev/null | sed "s/^/LAB built: /"; echo "LAB the finished pages ended with $e"; [ $e -eq 0 ] || bad=1
  echo "LAB $(ls dist/route-documents/*.html | wc -l) titled copies; $(grep -l "<h1>Couldn't reach the server</h1>" dist/index.html dist/route-documents/*.html | wc -l) pages carry the watch; index.html is $(wc -c < dist/index.html) bytes, $(gzip -c dist/index.html | wc -c) packed"
  git show origin/master:packages/web/index.html | wc -c | sed 's/^/LAB index.html on master, unbuilt, bytes: /'
  one=$(ls dist/route-documents/*.html | head -1); sed -i "s/<h1>Couldn't reach/<h1>Gone/" "$one"
  REQUIRE_WEB_DIST=1 $V --reporter=json --outputFile=$OUT/built-out.json src/__tests__/public-copy-sweep.test.ts > $OUT/built-out.log 2>&1; e=$?
  node ../../.checks-lab/red.mjs $OUT/built-out.json /dev/null | cut -c1-330 | sed "s/^/LAB built, one page without it: /"; echo "LAB one page without it ended with $e (must not be 0)"; [ $e -ne 0 ] || bad=1
  ;;
browser-first-file)
  CASE="first file will not load"
  pnpm exec playwright test --list --update-snapshots=none --reporter=json > $OUT/inventory.json; echo "LAB inventory sha256 $(sha256sum $OUT/inventory.json | cut -c1-64)"
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const all=[]; const walk=(s,p)=>{for(const x of s.specs??[])all.push([x.id,x.file,[...p,x.title].join(" > ")]);for(const y of s.suites??[])walk(y,[...p,y.title])}; for(const s of j.suites)walk(s,[s.title]); console.log("LAB cases listed:",all.length); for(const a of all.filter(a=>a[2].includes(process.argv[2])))console.log("LAB case",a.join(" | "))' $OUT/inventory.json "$CASE"
  run() { # run <name> <arguments>
    local name=$1; shift
    PLAYWRIGHT_JSON_OUTPUT_NAME=$OUT/$name.json xvfb-run --auto-servernum pnpm exec playwright test --update-snapshots=none --reporter=json "$@" > $OUT/$name.out 2>&1; local e=$?
    node -e 'const fs=require("fs");const n=process.argv[2];let j;try{j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch{console.log("LAB",n,"no report");process.exit()}const walk=(s)=>{for(const x of s.specs??[])for(const t of x.tests)for(const r of t.results)console.log("LAB",n,r.status,r.duration+"ms",x.title,(r.error?.message??"").replace(/\x1b\[[0-9;]*m/g,"").split("\n")[0]);for(const y of s.suites??[])walk(y)};for(const s of j.suites)walk(s)' $OUT/$name.json "$name"
    echo "LAB $name ended with $e after ${SECONDS}s"; return $e
  }
  run whole-file e2e/navigation.spec.ts || bad=1
  run five-times e2e/navigation.spec.ts -g "$CASE" --repeat-each=5 --retries=0 || bad=1
  git show origin/master:packages/web/index.html > index.html
  run without-the-mend e2e/navigation.spec.ts -g "$CASE" --retries=0 && bad=1
  git show HEAD:packages/web/index.html > index.html
  look
  ;;
esac
exit $bad
