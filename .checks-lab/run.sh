#!/usr/bin/env bash
# The very tree that is pushed. checks: lint of the finished files, the types, .github's own tests. browser-whole: the two spec files that
# press Send or open the list, whole, on an emptied store, after the drawing as the run does it, with no second try.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); bad=0
since() { echo $(( $(date +%s) - STARTED )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
STORE="$HOME/.cache/mesa_shader_cache $HOME/.cache/mesa_shader_cache_db"
empty() { rm -rf $STORE; }
size() { du -sk $STORE 2>/dev/null | awk '{t+=$1} END {print t+0 " KB"}'; }
one() { # <name> <warm 1 or 0> <arguments...>
  local name=$1 warm=$2; shift 2
  (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=$warm WAITS_FROM_MS=200 WAITS_FILE="$OUT/waits-$name.json" xvfb-run --auto-servernum pnpm exec playwright test "$@" --retries 0 --update-snapshots=none --reporter "list,$LAB/waits.mjs") > "$OUT/cases-$name.log" 2>&1
  local code=$?; echo "LAB $name warm=$warm code=$code: $(node "$LAB/first-times.mjs" "$OUT/waits-$name.json" 2>&1 | head -3) | store $(size)"
  plain "$OUT/cases-$name.log" | grep -aE "planner's hall|::warning|Error:" | cut -c1-260 | sed 's/^/LAB    /' | head -5; return $code
}
[ "$PART" = checks ] || (cd "$WEB" && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) > "$OUT/build.log" 2>&1 || { tail -30 "$OUT/build.log" | sed 's/^/LAB /'; exit 1; }
echo "LAB $PART built after $(since) s; $(lscpu | sed -n 's/^Model name: *//p')"
case "$PART" in
browser-whole)
  empty
  (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=1 WAITS_FROM_MS=700 WAITS_FILE="$OUT/waits-whole.json" xvfb-run --auto-servernum pnpm exec playwright test e2e/editor-mobile-shell.spec.ts e2e/public-config-flow.spec.ts --retries 0 --update-snapshots=none --reporter "list,$LAB/waits.mjs") > "$OUT/cases-whole.log" 2>&1 || bad=1
  echo "LAB whole after $(since) s: $(plain "$OUT/cases-whole.log" | grep -E '^ +[0-9]+ (passed|failed|skipped|flaky)' | tr -s ' ' | tr '\n' ',')"
  plain "$OUT/cases-whole.log" | grep -aE "^ +(✘|x) |Error:|planner's hall" | cut -c1-230 | sed 's/^/LAB   /' | head -30
  SHOW=12 node "$LAB/read-waits.mjs" packages/web "$OUT/waits-whole.json" | sed 's/^/LAB   /' | head -50
  (cd "$WEB" && pnpm exec vitest run src/__tests__/playwright-config.test.ts) > "$OUT/setting.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB the setting's tests $code: $(plain "$OUT/setting.log" | grep -E 'Tests +' | tr -s ' ')" ;;
checks)
  # The finished files alone for lint; the web app's types, .github's own tests and the settings' tests on the very tree that is pushed.
  (cd "$WEB" && node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js --max-warnings 0 e2e/support/warm-the-graphics.ts e2e/support/warm-the-server.ts e2e/support/plan-picture.ts e2e/editor-mobile-shell.spec.ts playwright.config.ts src/__tests__/playwright-config.test.ts) > "$OUT/lint.log" 2>&1 & lint=$!
  pnpm --filter @omnitwin/web typecheck > "$OUT/types.log" 2>&1 & types=$!
  node --test .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/github.log" 2>&1 || bad=1; echo "LAB .github tests: $(grep -E '^(# |ℹ )(tests|pass|fail|cancelled|skipped)' "$OUT/github.log" | tr -d '#ℹ' | tr '\n' ',') after $(since) s"; grep -E '^(not ok|✖)' "$OUT/github.log" | head -20 | sed 's/^/LAB   /'
  wait $lint; code=$?; [ $code = 0 ] || bad=1; echo "LAB lint of the finished files $code after $(since) s"; [ $code = 0 ] || tail -20 "$OUT/lint.log" | sed 's/^/LAB   /'
  wait $types; code=$?; [ $code = 0 ] || bad=1; echo "LAB the web app's types $code after $(since) s"; [ $code = 0 ] || tail -20 "$OUT/types.log" | sed 's/^/LAB   /'
  (cd "$WEB" && pnpm exec vitest run src/__tests__/config-files-are-checked.test.ts src/__tests__/playwright-config.test.ts) > "$OUT/setting.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB the settings' tests $code: $(plain "$OUT/setting.log" | grep -E 'Tests +' | tr -s ' ')" ;;
esac
cp -r "$WEB/test-results" "$OUT/test-results" 2>/dev/null
echo "LAB $PART done after $(since) s"; exit $bad
