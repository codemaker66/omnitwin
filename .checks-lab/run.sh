#!/usr/bin/env bash
# #795 joined with the master it lands on, and what rides with it.
# checks: types, lint of what changed, .github's own tests, the navigation cases. browser-send: the two spec files that press Send,
# on the built app as CI serves it, once whole with no second try; then the two phone cases five times each, every wait timed.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); bad=0
since() { echo $(( $(date +%s) - STARTED )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }
cases() { # <name> <arguments of playwright test...>
  local name=$1; shift
  (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=1 WAITS_FROM_MS=700 WAITS_FILE="$OUT/waits-$name.json" xvfb-run --auto-servernum pnpm exec playwright test "$@" --retries 0 --update-snapshots=none --reporter "list,$LAB/waits.mjs") > "$OUT/cases-$name.log" 2>&1; local code=$?; [ $code = 0 ] || bad=1
  echo "LAB $name: $code after $(since) s: $(plain "$OUT/cases-$name.log" | grep -E '^ +[0-9]+ (passed|failed|skipped|flaky)' | tr -s ' ' | tr '\n' ',')"
  plain "$OUT/cases-$name.log" | grep -aE '^ +(✘|x) |Error:' | cut -c1-230 | sed 's/^/LAB   /' | head -30
  (cd "$ROOT" && SHOW=12 node "$LAB/read-waits.mjs" packages/web "$OUT/waits-$name.json") | sed 's/^/LAB   /' | head -60
}
(cd "$WEB" && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) > "$OUT/build.log" 2>&1 || { tail -30 "$OUT/build.log" | sed 's/^/LAB /'; exit 1; }
echo "LAB $PART built after $(since) s; $(lscpu | sed -n 's/^Model name: *//p')"
case "$PART" in
browser-checks)
  node --test .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/github.log" 2>&1 & github=$!
  (cd "$WEB" && pnpm typecheck) > "$OUT/types.log" 2>&1 & types=$!
  wait $github || bad=1; echo "LAB .github tests: $(grep -E '^(# |ℹ )(tests|pass|fail|cancelled|skipped)' "$OUT/github.log" | tr -d '#ℹ' | tr '\n' ',') after $(since) s"; grep -E '^(not ok|✖)' "$OUT/github.log" | head -20 | sed 's/^/LAB   /'
  wait $types; code=$?; [ $code = 0 ] || bad=1; echo "LAB types $code after $(since) s"; [ $code = 0 ] || tail -20 "$OUT/types.log" | sed 's/^/LAB   /'
  (cd "$WEB" && pnpm exec eslint $(cat "$LAB/lint.txt")) > "$OUT/lint.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB lint $code after $(since) s"; [ $code = 0 ] || tail -20 "$OUT/lint.log" | sed 's/^/LAB   /'
  cases navigation e2e/navigation.spec.ts ;;
browser-send)
  rm -rf "$HOME/.cache/mesa_shader_cache" "$HOME/.cache/mesa_shader_cache_db"
  cases whole e2e/editor-mobile-shell.spec.ts e2e/public-config-flow.spec.ts
  rm -rf "$HOME/.cache/mesa_shader_cache" "$HOME/.cache/mesa_shader_cache_db"
  cases send e2e/editor-mobile-shell.spec.ts -g "places and saves a table" --repeat-each 5 ;;
esac
cp -r "$WEB/test-results" "$OUT/test-results" 2>/dev/null
echo "LAB $PART done after $(since) s"; exit $bad
