#!/usr/bin/env bash
# The hall drawn once before the first case, on the built app as CI serves it.
# browser-cold: the first planner case of a machine whose shader store has just been emptied, without the warm-up and with it, in turn;
#   the phone case that presses Send the same way; and what the warm-up says when no app answers.
# browser-whole: the two spec files that press Send, whole, on an emptied store, with no second try; then the setting's tests. checks: lint, types and .github's tests as CI runs them, with T-1048 on the tree.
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
browser-cold)
  one read-the-libraries 1 e2e/editor-mobile-shell.spec.ts -g "phone 390 uses" || true
  for i in 1 2 3; do
    empty; one "phone-$i-without" 0 e2e/editor-mobile-shell.spec.ts -g "phone 320 uses" || true
    empty; one "phone-$i-with" 1 e2e/editor-mobile-shell.spec.ts -g "phone 320 uses" || bad=1
  done
  one phone-kept 0 e2e/editor-mobile-shell.spec.ts -g "phone 320 uses" || true
  empty; one send-1-without 0 e2e/editor-mobile-shell.spec.ts -g "signed-out visitor places and saves a table" || true
  for i in 1 2; do empty; one "send-$i-with" 1 e2e/editor-mobile-shell.spec.ts -g "signed-out visitor places and saves a table" || bad=1; done
  empty; one desk-1-without 0 e2e/editor-interactions.spec.ts -g "F key opens the furniture panel" || true
  empty; one desk-1-with 1 e2e/editor-interactions.spec.ts -g "F key opens the furniture panel" || bad=1
  (cd "$WEB" && cat > e2e/nobody.lab.ts <<'TS'
import warm from "./support/warm-the-graphics.js";
export default async function nobody(): Promise<void> { await warm({ projects: [{ use: { baseURL: "http://127.0.0.1:9" } }] }); process.stdout.write("THE RUN GOES ON\n"); }
TS
  cat > nobody.config.ts <<'TS'
import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./e2e", testMatch: "none.ts", globalSetup: "./e2e/nobody.lab.ts" });
TS
  GITHUB_ACTIONS=true xvfb-run --auto-servernum pnpm exec playwright test --config nobody.config.ts --pass-with-no-tests) > "$OUT/nobody.log" 2>&1; plain "$OUT/nobody.log" | grep -aE "hall|GOES ON|warning" | sed 's/::warning/(warning)/; s/^/LAB nobody answers: /' | cut -c1-330 ;;
browser-whole)
  empty
  (cd "$WEB" && CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=1 WAITS_FROM_MS=700 WAITS_FILE="$OUT/waits-whole.json" xvfb-run --auto-servernum pnpm exec playwright test e2e/editor-mobile-shell.spec.ts e2e/public-config-flow.spec.ts --retries 0 --update-snapshots=none --reporter "list,$LAB/waits.mjs") > "$OUT/cases-whole.log" 2>&1 || bad=1
  echo "LAB whole after $(since) s: $(plain "$OUT/cases-whole.log" | grep -E '^ +[0-9]+ (passed|failed|skipped|flaky)' | tr -s ' ' | tr '\n' ',')"
  plain "$OUT/cases-whole.log" | grep -aE "^ +(✘|x) |Error:|planner's hall" | cut -c1-230 | sed 's/^/LAB   /' | head -30
  SHOW=12 node "$LAB/read-waits.mjs" packages/web "$OUT/waits-whole.json" | sed 's/^/LAB   /' | head -50
  (cd "$WEB" && pnpm exec vitest run src/__tests__/playwright-config.test.ts) > "$OUT/setting.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB the setting's tests $code: $(plain "$OUT/setting.log" | grep -E 'Tests +' | tr -s ' ')" ;;
checks)
  # Lint as CI runs it, over the settings files that T-1048 adds to the web app's lint line; every package's types; .github's own tests.
  node .github/scripts/lint-in-parts.mjs > "$OUT/lint.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB lint $code after $(since) s"; plain "$OUT/lint.log" | grep -aE "part [0-9]|config\.ts|error|failed" | cut -c1-200 | sed 's/^/LAB   /' | head -30
  node -e 'import("./.github/scripts/lint-in-parts.mjs").then((m) => { const f = m.lintTasks(process.cwd()).filter((t) => t.name.startsWith("packages/web, part")).flatMap((t) => t.command); console.log("LAB the settings files in the parts:", f.filter((x) => /^[^/]*\.config\.ts$/u.test(x)).join(" ")); })'
  pnpm -r typecheck > "$OUT/types.log" 2>&1 & types=$!
  node --test .github/gpu/*.test.mjs .github/scripts/*.test.mjs > "$OUT/github.log" 2>&1 || bad=1; echo "LAB .github tests: $(grep -E '^(# |ℹ )(tests|pass|fail|cancelled|skipped)' "$OUT/github.log" | tr -d '#ℹ' | tr '\n' ',') after $(since) s"; grep -E '^(not ok|✖)' "$OUT/github.log" | head -20 | sed 's/^/LAB   /'
  wait $types; code=$?; [ $code = 0 ] || bad=1; echo "LAB types $code after $(since) s"; [ $code = 0 ] || tail -20 "$OUT/types.log" | sed 's/^/LAB   /'
  (cd "$WEB" && pnpm exec vitest run src/__tests__/config-files-are-checked.test.ts src/__tests__/playwright-config.test.ts) > "$OUT/setting.log" 2>&1; code=$?; [ $code = 0 ] || bad=1; echo "LAB the settings' tests $code: $(plain "$OUT/setting.log" | grep -E 'Tests +' | tr -s ' ')" ;;
esac
cp -r "$WEB/test-results" "$OUT/test-results" 2>/dev/null
echo "LAB $PART done after $(since) s"; exit $bad
