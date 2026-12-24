#!/usr/bin/env bash
# run.sh <part>, from the root of the clone. What it finds goes into lab-out/, and result lines begin with LAB.
set -uo pipefail
PART=$1; ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; mkdir -p "$OUT"; export LAB_DIR=$OUT; rc=0
BASE=$(git merge-base origin/master HEAD)
say() { echo "LAB $*"; }
step() { # <label> <expected exit> <command...>
  local label=$1 want=$2 log s=$SECONDS code; shift 2; log=$OUT/$(echo "$label" | tr -c 'a-zA-Z0-9\n' '-' | cut -c1-70).log
  "$@" > "$log" 2>&1; code=$?; say "$label: exit $code (want $want) in $((SECONDS - s)) s"
  if { [ "$want" = 0 ] && [ $code != 0 ]; } || { [ "$want" = 1 ] && [ $code != 1 ]; }; then rc=1; say "  NOT AS WANTED"; grep -aE "FAIL|Error|error|×|✗|AssertionError|✖" "$log" | head -25 | cut -c1-300 | sed 's/^/LAB   /'; tail -12 "$log" | cut -c1-300 | sed 's/^/LAB   | /'; fi
}
why() { # <label>: which cases went red for a planted fault, and that the suite ran at all
  sed 's/\x1b\[[0-9;]*m//g' "$OUT/$(echo "$1" | tr -c 'a-zA-Z0-9\n' '-' | cut -c1-70).log" | grep -aE "^ FAIL |^ *Tests |ReferenceError" | sort -u | head -6 | cut -c1-260 | sed 's/^/LAB     red: /'
}
changed() { git diff --name-only --diff-filter=d "$BASE" HEAD -- "packages/$1" | grep '\.tsx\?$' | sed "s#^packages/$1/##"; }
suites() { # <package> <files...>, three at a time
  local p=$1; shift; cd "$ROOT/packages/$p" || exit 9; local t=("$@") i
  for ((i = 0; i < ${#t[@]}; i += 3)); do step "$p $(for f in "${t[@]:i:3}"; do basename "$f" | sed 's/\.test\..*//'; done | tr '\n' ' ')" 0 pnpm exec vitest run "${t[@]:i:3}"; done; cd "$ROOT"
}
plant() { # <package> <file> <perl edit> <test> <label>: the old fault back once; the test must go red
  cd "$ROOT/packages/$1"; cp "$2" "$OUT/keep"; perl -0pi -e "$3" "$2"
  if cmp -s "$2" "$OUT/keep"; then say "PLANT $5: the edit changed nothing"; rc=1; else step "PLANT $5" 1 pnpm exec vitest run "$4"; why "PLANT $5"; fi; cp "$OUT/keep" "$2"; rm -f "$OUT/keep"; cd "$ROOT"
}
one() { # <web folder> <label> <release> <touched file>
  local s=$SECONDS; cd "$1"; cp "$LAB/vite.lab.config.ts" ./vite.lab.config.ts
  LAB_OUT=$ROOT/../dist-$2 LAB_STATS=$OUT/chunks-$2.json LAB_RELEASE=$3 VITE_SENTRY_RELEASE=$3 VERCEL_GIT_COMMIT_SHA=$3 VITE_VERCEL_GIT_COMMIT_SHA=$3 VITE_VERCEL_URL=site-$3.example VITE_VERCEL_DEPLOYMENT_ID=dpl_$3 VITE_VERCEL_GIT_COMMIT_MESSAGE="release $3" VITE_VERCEL_ENV=production VITE_CLERK_GOOGLE_SIGN_IN_ENABLED=true LAB_TOUCH=${4:-} \
    VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck NODE_OPTIONS=--max-old-space-size=6144 pnpm exec vite build --config vite.lab.config.ts > "$OUT/build-$2.log" 2>&1
  local code=$?; rm -f vite.lab.config.ts; say "built $2: exit $code in $((SECONDS - s)) s"; grep -iE "circular|warn|error" "$OUT/build-$2.log" | sort | uniq -c | head -8 | cut -c1-260 | sed 's/^/LAB   /'; [ $code = 0 ] || rc=1; cd "$ROOT"
}
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb; DESK=components/dashboard/StuckWork.tsx
three() { # <web folder> <label>: a release, the next with the same code, the next with one desk changed; then who downloads what
  one "$1" "$2" $A; one "$1" "$2-next" $B; one "$1" "$2-desk" $B $DESK
  cd "$ROOT/packages/web"; node "$LAB/routes.mjs" "$2" "$ROOT/../dist-$2" "$ROOT/../dist-$2-next" "$ROOT/../dist-$2-desk" || rc=1
  timeout 600 node "$LAB/visit.mjs" "$2" "$ROOT/../dist-$2" "$ROOT/../dist-$2-next" "$ROOT/../dist-$2-desk" || { rc=1; say "visit $2 did not finish"; }; cd "$ROOT"
}
case $PART in
check)
  CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; rc=$?; tail -40 "$OUT/check.log" | sed 's/^/LAB /';;
api)
  mapfile -t t < <( (changed api | grep '__tests__/.*\.test\.ts$'; cd packages/api; for f in refused-connection-answered-503 runtime-profile-verified-byte-cache env state-machines/proposal conversations-ws; do [ -f "src/__tests__/$f.test.ts" ] && echo "src/__tests__/$f.test.ts"; done) | sort -u)
  say "API suites: ${t[*]}"; suites api "${t[@]}"
  cp packages/api/.env.production.example "$OUT/keep.txt"; git show "$BASE:packages/api/.env.production.example" > packages/api/.env.production.example
  cd packages/api; step "PLANT the old settings template" 1 pnpm exec vitest run src/__tests__/settings-templates.test.ts; why "PLANT the old settings template"; cd "$ROOT"; cp "$OUT/keep.txt" packages/api/.env.production.example; rm "$OUT/keep.txt"
  step "tooling tests of .github" 0 node --test .github/scripts/*.test.mjs .github/gpu/*.test.mjs;;
knip)
  for c in knip knip-notests; do VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck DATABASE_URL=postgresql://nobody:nobody@127.0.0.1:1/none pnpm dlx knip@5 -c "$LAB/$c.json" --reporter json --no-exit-code --no-progress > "$OUT/$c.json" 2> "$OUT/$c.err.txt"; say "$c exit $? $(wc -c < "$OUT/$c.json") bytes"; head -c 300 "$OUT/$c.err.txt" | grep -a ERROR | sed 's/^/LAB   /'; sed 's/\x1b\[[0-9;]*m//g' "$OUT/$c.err.txt" | grep -aE '^(Error|ERROR|Reason)' | head -3 | sed 's/^/LAB   /'; done;;
web)
  suites types src/__tests__/event-plan-lifecycle.test.ts src/__tests__/asset-version.test.ts src/__tests__/enquiry-module-imports.test.ts
  suites web src/lib/__tests__/shared-chunk.test.ts src/observability/__tests__/page-release.test.ts src/components/__tests__/PerfOverlayMount.test.tsx \
    src/__tests__/sentry.test.ts src/__tests__/vite-config-env.test.ts src/__tests__/startup-guardrails.test.ts \
    src/__tests__/bundle-splitting.test.ts src/components/__tests__/PerfOverlay.test.tsx src/observability/__tests__/failure-reports.test.ts \
    src/__tests__/error-boundary.test.tsx src/__tests__/route-error-boundary.test.tsx src/lib/__tests__/route-documents.test.tsx \
    src/lib/__tests__/home-route-preload-plugin.test.ts src/observability/__tests__/web-vitals.test.ts src/__tests__/auth-components.test.ts \
    src/__tests__/vercel-cache-headers.test.ts src/lib/__tests__/setup-cards.test.ts src/components/planner-chrome/__tests__/catalogue.test.tsx \
    src/__tests__/house-tokens.test.ts src/__tests__/sspp-performance-budget.test.ts src/__tests__/public-claim-guard.test.ts
  plant web src/lib/sentry-upload.ts 's/inject: false,/inject: true,/' src/lib/__tests__/shared-chunk.test.ts "the reporter writes the release into each script"
  plant web src/lib/release-meta-plugin.ts 's/\|\| name\.startsWith\("VITE_VERCEL_"\)//' src/lib/__tests__/shared-chunk.test.ts "the deployment left among the settings"
  plant web src/observability/sentry.ts 's/\Qinitialized = false;\E/initialized = false; const everySetting: Record<string, unknown> = import.meta.env; void everySetting;/' src/observability/__tests__/page-release.test.ts "the settings used whole"
  plant web src/observability/sentry.ts 's/VITE_SENTRY_RELEASE: pageRelease\(\)/VITE_SENTRY_RELEASE: undefined/' src/observability/__tests__/page-release.test.ts "error reports without the release"
  plant web src/main.tsx 's#\Qimport { PerfOverlayMount } from "./components/PerfOverlayMount.js"\E#import { PerfOverlay as PerfOverlayMount } from "./components/PerfOverlay.js"#' src/components/__tests__/PerfOverlayMount.test.tsx "the profiler in the entry"
  plant types src/event-plan-lifecycle.ts 's/runtime-package-status\.js/asset-version.js/' src/__tests__/enquiry-module-imports.test.ts "the event plan on the asset registry"
  git status --short | grep -v lab-out | sed 's/^/LAB left changed: /';;
browser-before)
  git worktree add -q ../before "$BASE" && (cd ../before && pnpm install --frozen-lockfile > "$OUT/install-before.log" 2>&1 && pnpm --filter @omnitwin/types build >> "$OUT/install-before.log" 2>&1); say "the code before: $(git -C ../before rev-parse --short HEAD), install exit $?"
  three "$ROOT/../before/packages/web" before;;
browser-after)
  three "$ROOT/packages/web" after
  # The three checks CI runs on the site it built, on this one, with the public folder beside it.
  cd packages/web; rm -rf dist; cp -r "$ROOT/../dist-after" dist; cp -rn public/. dist/
  step "CI's checks of the built site" 0 env REQUIRE_WEB_DIST=1 pnpm exec vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts
  say "pages naming the release: $(grep -rl 'venviewer-release' dist --include=*.html | wc -l) of $(find "$ROOT/../dist-after" -name '*.html' | wc -l) built"; cd "$ROOT"
  # The old fault, on the real site: with the release in each script the same check must go red.
  U=packages/web/src/lib/sentry-upload.ts; cp $U "$OUT/keep"; sed -i 's/inject: false,/inject: true,/' $U; one "$ROOT/packages/web" planted $A; cp "$OUT/keep" $U
  cd packages/web; rm -rf dist; cp -r "$ROOT/../dist-planted" dist; step "PLANT the release in each script of the real site" 1 env REQUIRE_WEB_DIST=1 pnpm exec vitest run src/__tests__/hud-chunk-isolation.test.ts; why "PLANT the release in each script of the real site";;
browser-site)
  # The site as CI builds it, with the test sign-in, and the pages a signed-in person opens.
  # Left out: three cases that open a captured room, which a built site outside a preview keeps closed.
  cd packages/web; VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true pnpm exec vite build > "$OUT/build-site.log" 2>&1; say "built the site: exit $?"
  sed 's/screenshot: "only-on-failure"/screenshot: "on"/' playwright.config.ts > playwright.lab.config.ts
  export E2E_WEB_SERVER=preview VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck
  xvfb-run --auto-servernum timeout 1000 pnpm exec playwright test --config playwright.lab.config.ts e2e/performance.spec.ts e2e/sspp-hardening.spec.ts --grep-invert 'visual route screenshot|room showcase|public room selector' --update-snapshots=none --retries=0 > "$OUT/site-cases.log" 2>&1; code=$?; say "cases on the built site: exit $code"; grep -aE "^\s+[0-9]+ (passed|failed|skipped|flaky)|^\s+\[chromium\]" "$OUT/site-cases.log" | sort -u | cut -c1-220 | sed 's/^/LAB   /'; [ $code = 0 ] || rc=1
  mkdir -p "$OUT/pictures"; find test-results -name '*.png' | while read -r f; do cp "$f" "$OUT/pictures/$(echo "$f" | tr '/' '_' | cut -c14-160)"; done;;
esac
rm -f "$OUT/keep"; say "part $PART ends with $rc"; exit $rc
