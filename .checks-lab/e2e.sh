#!/usr/bin/env bash
# Runs the browser cases of the named files as CI's browser shards do (Playwright starts the dev server, the planner is
# opened once first, one worker, the cases for the graphics card and the built site left out), with no retries, and adds
# one line per run of a case to this part's results.
#   PART=<n> SPECS="a b" bash e2e.sh <name> [more Playwright options]
set -u
NAME=$1; shift
HOGS=()
for _ in $(seq 1 "${BUSY:-0}"); do node -e 'for (;;);' & HOGS+=($!); done
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$RUNNER_TEMP/not-cpu-tests.txt"
cd packages/web
FILES=()
for one in $SPECS; do [ -f "e2e/$one.spec.ts" ] || { echo "no such file: $one"; exit 2; }; FILES+=("e2e/$one.spec.ts"); done
PLAYWRIGHT_JSON_OUTPUT_FILE="$LAB_OUT/$NAME.json" PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB_OUT/$NAME.json" E2E_WARM_UP=1 xvfb-run --auto-servernum node node_modules/@playwright/test/cli.js test "${FILES[@]}" --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --update-snapshots=none --project=chromium --retries=0 --reporter=line,json --output="$LAB_OUT/$NAME-output" "$@"
s=$?
for h in "${HOGS[@]}"; do kill -9 "$h" 2>/dev/null; done
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const out=[];const walk=(s)=>{for(const t of s.specs??[])for(const x of t.tests??[])for(const y of x.results??[])out.push(`  ${process.argv[2]}: ${t.title}: ${y.status} in ${(y.duration/1000).toFixed(1)} s${y.error?` (${String(y.error.message??"").replace(/\u001b\[[0-9;]*m/g,"").split("\n")[0].slice(0,160)})`:""}`);for(const c of s.suites??[])walk(c);};for(const s of r.suites??[])walk(s);require("fs").appendFileSync(process.argv[3],out.join("\n")+"\n");' "$LAB_OUT/$NAME.json" "$NAME" "$LAB_OUT/results-$PART.txt" || echo "  $NAME: no report" >> "$LAB_OUT/results-$PART.txt"
exit $s
