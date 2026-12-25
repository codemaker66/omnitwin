#!/usr/bin/env bash
# Whoever opens the site while a release switches over is not locked out afterwards (T-1083): the tests and the mistakes they have to catch, the site in three
# real browsers with a server that plays the switch, before and after, and the browser cases.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; bad=0; mkdir -p "$OUT"
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
build() { # build <name>
  VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck pnpm exec vite build --outDir "$ROOT/lab-dist/$1" --emptyOutDir > "$OUT/build-$1.log" 2>&1; local e=$?
  echo "LAB built $1: exit $e, $(ls "$ROOT/lab-dist/$1/assets" 2>/dev/null | wc -l) files, $(ls "$ROOT/lab-dist/$1/route-documents" 2>/dev/null | wc -l) titled copies, index.html $(wc -c < "$ROOT/lab-dist/$1/index.html") bytes, $(gzip -c "$ROOT/lab-dist/$1/index.html" | wc -c) packed, after ${SECONDS}s"; [ $e = 0 ] || { bad=1; tail -20 "$OUT/build-$1.log" | sed 's/^/LAB   /'; }
}
cd "$WEB"
case $PART in
checks)
  pnpm exec vitest run --reporter=json --outputFile="$OUT/near.json" $(cat "$LAB/near.txt") > "$OUT/near.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  node "$LAB/red.mjs" "$OUT/near.json" /dev/null | cut -c1-600 | sed 's/^/LAB near: /'; echo "LAB near ended with $e after ${SECONDS}s"; plain "$OUT/near.log" | grep -a "Unhandled\|unhandled" | head -5 | sed 's/^/LAB   /'
  python3 "$LAB/plants.py" || bad=1; echo "LAB plants after ${SECONDS}s"
  pnpm exec eslint $(git diff --name-only --diff-filter=AM --relative "$BASE" HEAD -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts') > "$OUT/lint.log" 2>&1; e=$?; [ $e = 0 ] || bad=1; echo "LAB lint of the changed files: $e after ${SECONDS}s"; [ $e = 0 ] || tail -40 "$OUT/lint.log" | sed 's/^/LAB   /'
  pnpm run typecheck > "$OUT/types.log" 2>&1; e=$?; [ $e = 0 ] || bad=1; echo "LAB types: $e after ${SECONDS}s"; [ $e = 0 ] || grep -a "error TS" "$OUT/types.log" | head -30 | sed 's/^/LAB   /'
  VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck pnpm run build > "$OUT/build.log" 2>&1; echo "LAB build: $? after ${SECONDS}s"
  REQUIRE_WEB_DIST=1 pnpm exec vitest run --reporter=json --outputFile="$OUT/built.json" src/__tests__/public-copy-sweep.test.ts src/__tests__/twin-chunk-budget.test.ts > "$OUT/built.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  node "$LAB/red.mjs" "$OUT/built.json" /dev/null | cut -c1-600 | sed 's/^/LAB the finished pages: /'; echo "LAB $(grep -l "__vvFilesMended" dist/index.html dist/route-documents/*.html | wc -l) finished pages carry the mend"; rm -rf dist ;;
browser-store)
  pnpm exec playwright install --with-deps firefox webkit > "$OUT/browsers.log" 2>&1; echo "LAB browsers ready after ${SECONDS}s"
  # A certificate of our own, made here and trusted on this machine only, which lives for one job.
  T=$RUNNER_TEMP/trust; mkdir -p "$T"; sudo apt-get install -y -q libnss3-tools > "$OUT/apt.log" 2>&1 || tail -5 "$OUT/apt.log"
  openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Switch lab" -keyout "$T/ca.key" -out "$T/ca.pem" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
  openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$T/key.pem" -out "$T/leaf.csr" 2>/dev/null
  printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$T/leaf.txt"
  openssl x509 -req -sha256 -days 30 -in "$T/leaf.csr" -CA "$T/ca.pem" -CAkey "$T/ca.key" -CAcreateserial -extfile "$T/leaf.txt" -out "$T/cert.pem" 2>/dev/null
  openssl x509 -pubkey -noout -in "$T/cert.pem" | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64 > "$T/spki.txt"
  sudo cp "$T/ca.pem" /usr/local/share/ca-certificates/switch-lab.crt; sudo update-ca-certificates > /dev/null 2>&1; sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0 || true
  build after
  mkdir -p "$OUT/kept/src"; cp index.html "$OUT/kept/"; cp src/route-error-boundary.tsx "$OUT/kept/src/"
  git show "$BASE:packages/web/index.html" > index.html; git show "$BASE:packages/web/src/route-error-boundary.tsx" > src/route-error-boundary.tsx
  build before
  cp "$OUT/kept/index.html" index.html; cp "$OUT/kept/src/route-error-boundary.tsx" src/; rm -rf "$OUT/kept"
  echo "LAB files of the same name in both: $(comm -12 <(ls "$ROOT/lab-dist/before/assets") <(ls "$ROOT/lab-dist/after/assets") | wc -l) of $(ls "$ROOT/lab-dist/after/assets" | wc -l)"
  timeout 1080 node "$LAB/store.mjs" "$ROOT/lab-dist/before" "$ROOT/lab-dist/after" "$OUT/seen" "$T" > "$OUT/store.log" 2>&1; e=$?; [ $e = 0 ] || bad=1
  cut -c1-900 "$OUT/store.log" | sed '/^LAB/!s/^/LAB   /'; echo "LAB store ended with $e after ${SECONDS}s"
  rm -rf "$ROOT/lab-dist" "$T" ;;
browser-e2e)
  run() { # run <name> <arguments>
    local name=$1; shift
    PLAYWRIGHT_JSON_OUTPUT_NAME=$OUT/$name.json xvfb-run --auto-servernum pnpm exec playwright test --update-snapshots=none --reporter=json "$@" > "$OUT/$name.out" 2>&1; local e=$?
    node -e 'const fs=require("fs");const n=process.argv[2];let j;try{j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch{console.log("LAB",n,"no report");process.exit()}const walk=(s)=>{for(const x of s.specs??[])for(const t of x.tests)for(const r of t.results)console.log("LAB",n,r.status,r.duration+"ms",x.title,(r.error?.message??"").replace(/\x1b\[[0-9;]*m/g,"").split("\n")[0]);for(const y of s.suites??[])walk(y)};for(const s of j.suites)walk(s)' "$OUT/$name.json" "$name" | cut -c1-330
    echo "LAB $name ended with $e after ${SECONDS}s"; return $e
  }
  run whole-file e2e/navigation.spec.ts || bad=1
  run ten-times e2e/navigation.spec.ts -g "first file will not load|told to keep as missing" --repeat-each=10 --retries=0 || bad=1
  git show "$BASE:packages/web/index.html" > index.html
  run without-the-mend e2e/navigation.spec.ts -g "first file will not load|told to keep as missing" --retries=0 && bad=1
  git show HEAD:packages/web/index.html > index.html ;;
esac
exit $bad
