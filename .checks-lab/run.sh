#!/usr/bin/env bash
# run.sh <part>, from the root of the clone. What it finds goes into lab-out/, and result lines begin with LAB.
set -uo pipefail
PART=$1; ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; mkdir -p "$OUT"; export LAB_DIR=$OUT; rc=0
# The branch of this lab grew from an older master: the change is put as one commit on the master it stands on.
ON=2398b3c1e92159b8ade60159808a077a3955db1e
ONE=$(git -c user.name=lab -c user.email=lab@example.invalid commit-tree 'HEAD^{tree}' -p $ON -m "the change, on the master it stands on") && git checkout -q -B lab "$ONE"
BASE=$(git merge-base origin/master HEAD); [ "$BASE" = $ON ] || { echo "LAB the change does not stand on $ON"; exit 9; }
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
readers() { # <package>: the tests that read the whole tree as text, which scripts/check.sh leaves out
  local r; mapfile -t r < <(grep "^packages/$1/" "$LAB/readers.txt" | sed "s#^packages/$1/##"); say "$1: ${#r[@]} tests that read the whole tree"
  cd "$ROOT/packages/$1" || exit 9; step "$1 tests that read the whole tree" 0 pnpm exec vitest run "${r[@]}"; sed 's/\x1b\[[0-9;]*m//g' "$OUT/$1-tests-that-read-the-whole-tree.log" | grep -aE "^ *(Tests|Test Files) " | sed 's/^/LAB   /'; cd "$ROOT"
}
plant() { # <package> <file> <perl edit> <test> <label>: the old fault back once; the test must go red
  cd "$ROOT/packages/$1"; cp "$2" "$OUT/keep"; perl -0pi -e "$3" "$2"
  if cmp -s "$2" "$OUT/keep"; then say "PLANT $5: the edit changed nothing"; rc=1; else step "PLANT $5" 1 pnpm exec vitest run "$4"; why "PLANT $5"; fi; cp "$OUT/keep" "$2"; rm -f "$OUT/keep"; cd "$ROOT"
}
one() { # <web folder> <label> <release> <touched file>
  local s=$SECONDS; cd "$1"; cp "$LAB/vite.lab.config.ts" ./vite.lab.config.ts
  if grep -q 'export function sentryPlugins' src/lib/sentry-upload.ts 2>/dev/null; then echo 'export { sentryPlugins, sentryUploadOptions } from "./src/lib/sentry-upload";'
  else echo 'export const sentryPlugins = undefined, sentryUploadOptions = undefined;'; fi > lab-own.ts
  LAB_OUT=$ROOT/../dist-$2 LAB_STATS=$OUT/chunks-$2.json LAB_RELEASE=$3 VITE_SENTRY_RELEASE=$3 VERCEL_GIT_COMMIT_SHA=$3 VITE_VERCEL_GIT_COMMIT_SHA=$3 VITE_VERCEL_URL=site-$3.example VITE_VERCEL_DEPLOYMENT_ID=dpl_$3 VITE_VERCEL_GIT_COMMIT_MESSAGE="release $3" VITE_VERCEL_ENV=production VITE_CLERK_GOOGLE_SIGN_IN_ENABLED=true LAB_TOUCH=${4:-} \
    VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck NODE_OPTIONS=--max-old-space-size=6144 pnpm exec vite build --config vite.lab.config.ts > "$OUT/build-$2.log" 2>&1
  local code=$?; rm -f vite.lab.config.ts lab-own.ts; say "built $2: exit $code in $((SECONDS - s)) s"; grep -iE "circular|warn|error" "$OUT/build-$2.log" | sort | uniq -c | head -8 | cut -c1-260 | sed 's/^/LAB   /'; [ $code = 0 ] || rc=1; cd "$ROOT"
}
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb; DESK=components/dashboard/StuckWork.tsx
names() { # <label> <first> <next>: two builds of one kind
  node "$LAB/names.mjs" "$1" "$ROOT/../dist-$2" "$OUT/chunks-$2.json" "$ROOT/../dist-$3" "$OUT/chunks-$3.json" || { rc=1; say "$1: NOT AS WANTED"; }
}
three() { # <web folder> <label>: a release, the next with the same code, the next with one desk changed; then who downloads what
  one "$1" "$2" $A; one "$1" "$2-next" $B; one "$1" "$2-desk" $B $DESK
  cd "$ROOT/packages/web"; node "$LAB/routes.mjs" "$2" "$ROOT/../dist-$2" "$ROOT/../dist-$2-next" "$ROOT/../dist-$2-desk" || rc=1
  timeout 900 node "$LAB/visit.mjs" "$2" "$ROOT/../dist-$2" "$ROOT/../dist-$2-next" "$ROOT/../dist-$2-desk" || { rc=1; say "visit $2 did not finish"; }; cd "$ROOT"
}
case $PART in
check)
  CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; rc=$?; tail -40 "$OUT/check.log" | sed 's/^/LAB /';;
api)
  mapfile -t t < <( (changed api | grep '__tests__/.*\.test\.ts$'; cd packages/api; for f in refused-connection-answered-503 runtime-profile-verified-byte-cache env env-reads state-machines/proposal conversations-ws; do [ -f "src/__tests__/$f.test.ts" ] && echo "src/__tests__/$f.test.ts"; done) | sort -u)
  say "API suites: ${t[*]}"; suites api "${t[@]}"; readers api
  cp packages/api/.env.production.example "$OUT/keep.txt"; git show "$BASE:packages/api/.env.production.example" > packages/api/.env.production.example
  cd packages/api; step "PLANT the old settings template" 1 pnpm exec vitest run src/__tests__/settings-templates.test.ts; why "PLANT the old settings template"; cd "$ROOT"; cp "$OUT/keep.txt" packages/api/.env.production.example; rm "$OUT/keep.txt"
  step "tooling tests of .github" 0 node --test .github/scripts/*.test.mjs .github/gpu/*.test.mjs; grep -aE "^[^ ]+ (tests|pass|fail|skipped) [0-9]+" "$OUT"/tooling-tests-of--github*.log | sed 's/^/LAB   /'
  # The unused-code tool: it must answer, and its answer is counted, so that "nothing found" cannot be "nothing said".
  for c in knip knip-notests; do VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck DATABASE_URL=postgresql://nobody:nobody@127.0.0.1:1/none pnpm dlx knip@5 -c "$LAB/$c.json" --reporter json --no-exit-code --no-progress > "$OUT/$c.json" 2> "$OUT/$c.err.txt"; say "$c exit $? $(wc -c < "$OUT/$c.json") bytes"; head -c 300 "$OUT/$c.err.txt" | grep -a ERROR | sed 's/^/LAB   /'; sed 's/\x1b\[[0-9;]*m//g' "$OUT/$c.err.txt" | grep -aE '^(Error|ERROR|Reason)' | head -3 | sed 's/^/LAB   /'; done
  node -e 'for (const c of ["knip", "knip-notests"]) { let o; try { o = JSON.parse(require("fs").readFileSync(process.argv[1] + "/" + c + ".json", "utf8")); } catch (e) { console.log("LAB " + c + ": NO ANSWER"); process.exitCode = 1; continue; } const n = {}; for (const i of o.issues ?? []) for (const [k, v] of Object.entries(i)) if (Array.isArray(v)) n[k] = (n[k] ?? 0) + v.length; console.log("LAB " + c + " answers: " + (o.files ?? []).length + " files, " + JSON.stringify(n)); if ((o.issues ?? []).length === 0) process.exitCode = 1; }' "$OUT" || rc=1;;
web)
  suites types src/__tests__/event-plan-lifecycle.test.ts src/__tests__/asset-version.test.ts src/__tests__/enquiry-module-imports.test.ts
  suites web src/lib/__tests__/shared-chunk.test.ts src/observability/__tests__/page-release.test.ts src/components/__tests__/PerfOverlayMount.test.tsx \
    src/__tests__/sentry.test.ts src/__tests__/vite-config-env.test.ts src/__tests__/startup-guardrails.test.ts \
    src/__tests__/bundle-splitting.test.ts src/components/__tests__/PerfOverlay.test.tsx src/observability/__tests__/failure-reports.test.ts \
    src/__tests__/error-boundary.test.tsx src/__tests__/route-error-boundary.test.tsx src/lib/__tests__/route-documents.test.tsx \
    src/lib/__tests__/home-route-preload-plugin.test.ts src/observability/__tests__/web-vitals.test.ts src/__tests__/auth-components.test.ts \
    src/__tests__/vercel-cache-headers.test.ts src/lib/__tests__/setup-cards.test.ts src/components/planner-chrome/__tests__/catalogue.test.tsx \
    src/__tests__/house-tokens.test.ts src/__tests__/sspp-performance-budget.test.ts src/__tests__/public-claim-guard.test.ts \
    src/__tests__/first-file-fails.test.tsx src/__tests__/planner-boot-prefetch.test.ts
  readers web
  plant web src/lib/sentry-upload.ts 's/inject: false,/inject: true,/' src/lib/__tests__/shared-chunk.test.ts "the reporter writes the release into each script"
  plant web src/lib/release-meta-plugin.ts 's/\|\| name\.startsWith\("VITE_VERCEL_"\)//' src/lib/__tests__/shared-chunk.test.ts "the deployment left among the settings"
  plant web src/lib/steady-marks-plugin.ts 's/if \(mark === undefined\) return null;/if (mark !== "") return null;/' src/lib/__tests__/shared-chunk.test.ts "the reporter's own marks, which follow the count"
  plant web src/lib/steady-marks-plugin.ts 's/holds\.get\(standIn\) \?\? standIn/""/' src/lib/__tests__/shared-chunk.test.ts "the count left out, and nothing said of the file that is opened"
  plant web src/lib/steady-marks-plugin.ts 's/code: code\.replaceAll\(mark,/code: code.replace(mark,/' src/lib/__tests__/shared-chunk.test.ts "the mark in one of its two places only"
  plant web src/lib/steady-marks-plugin.ts 's/relative\(root, path\)/path/' src/lib/__tests__/shared-chunk.test.ts "the folder of the build in the mark"
  plant web src/lib/steady-marks-plugin.ts 's/enforce: "post",//' src/lib/__tests__/shared-chunk.test.ts "the mark made before the styles have their names"
  plant web src/lib/steady-marks-plugin.ts 's/\.replace\(INSTALLED_BESIDE, "\$1"\)//' src/lib/__tests__/shared-chunk.test.ts "what a package was installed beside in the mark"
  plant web src/observability/sentry.ts 's/\Qinitialized = false;\E/initialized = false; const everySetting: Record<string, unknown> = import.meta.env; void everySetting;/' src/observability/__tests__/page-release.test.ts "the settings used whole"
  plant web src/observability/sentry.ts 's/VITE_SENTRY_RELEASE: pageRelease\(\)/VITE_SENTRY_RELEASE: undefined/' src/observability/__tests__/page-release.test.ts "error reports without the release"
  plant web src/main.tsx 's#\Qimport { PerfOverlayMount } from "./components/PerfOverlayMount.js"\E#import { PerfOverlay as PerfOverlayMount } from "./components/PerfOverlay.js"#' src/components/__tests__/PerfOverlayMount.test.tsx "the profiler in the entry"
  plant types src/event-plan-lifecycle.ts 's/runtime-package-status\.js/asset-version.js/' src/__tests__/enquiry-module-imports.test.ts "the event plan on the asset registry"
  git status --short | grep -v lab-out | sed 's/^/LAB left changed: /';;
browser-gates)
  # The database gates by CI's own command, and the phone's planner cases on CI's own built app, its hall opened once before.
  export VENVIEWER_PLATFORM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_event_access_test VENVIEWER_INTEGRATION_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_integration_test
  step "the database gates, as CI runs them" 0 node .github/scripts/lanes.mjs --lanes 4 --job 1/1 --image mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811 --databases-from VENVIEWER_ --port 55477 --minutes 12 --logs "$OUT/lanes" \
    --beside "pnpm --filter @omnitwin/api run test:event-access-db" --beside "pnpm --filter @omnitwin/api run test:integration-db" -- pnpm --filter @omnitwin/api run test:platform-db --shard '{shard}'
  sed 's/\x1b\[[0-9;]*m//g' "$OUT"/the-database-gates*.log | grep -aE "Tests  |Test Files  |passed|lane .*(exit|done)" | sort -u | head -24 | cut -c1-200 | sed 's/^/LAB   /'
  step "the app, as CI builds it for its browser cases" 0 pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development
  step "the phone's planner cases" 0 env CI=1 E2E_WEB_SERVER=built E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test e2e/editor-mobile-shell.spec.ts --update-snapshots=none
  sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT"/the-phone-s-planner-cases*.log | grep -aE "planner.s hall|^ +[0-9]+ (passed|failed|flaky|skipped)|retry" | cut -c1-240 | sed 's/^/LAB   /';;
browser-before)
  git worktree add -q ../before "$BASE" && (cd ../before && pnpm install --frozen-lockfile > "$OUT/install-before.log" 2>&1 && pnpm --filter @omnitwin/types build >> "$OUT/install-before.log" 2>&1); say "the code before: $(git -C ../before rev-parse --short HEAD), install exit $?"
  three "$ROOT/../before/packages/web" before;;
browser-after)
  three "$ROOT/packages/web" after
  # The three checks CI runs on the site it built, on this one, with the public folder beside it.
  cd packages/web; rm -rf dist; cp -r "$ROOT/../dist-after" dist; cp -rn public/. dist/
  step "CI's checks of the built site" 0 env REQUIRE_WEB_DIST=1 pnpm exec vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts
  n=$(grep -rl 'venviewer-release" content="'$A dist --include=*.html | wc -l); all=$(find "$ROOT/../dist-after" -name '*.html' | wc -l); say "pages naming the release: $n of $all built"; [ "$n" = "$all" ] || rc=1; cd "$ROOT"
  names steady-next after after-next; names steady-desk after after-desk
  # The old fault, on the real site: with the release in each script the same check must go red.
  U=packages/web/src/lib/sentry-upload.ts; cp $U "$OUT/keep"; sed -i 's/inject: false,/inject: true,/' $U; one "$ROOT/packages/web" planted $A; cp "$OUT/keep" $U
  cd packages/web; rm -rf dist; cp -r "$ROOT/../dist-planted" dist; step "PLANT the release in each script of the real site" 1 env REQUIRE_WEB_DIST=1 pnpm exec vitest run src/__tests__/hud-chunk-isolation.test.ts; why "PLANT the release in each script of the real site";;
neighbours)
  # Real neighbouring versions of the project, each with this change's build settings laid over it, and as it was.
  git diff "$BASE" HEAD -- packages/web/src packages/web/vite.config.ts packages/types/src ':(exclude)*__tests__*' > "$OUT/settings.diff"; say "laid over: $(grep -c '^diff' "$OUT/settings.diff") files"; prev=""
  # The last of them is the master that this change stands on: the site as it is, and as this change makes it.
  for v in 6c20f24c05 691f1569bf beb5b88da7; do
    git worktree add -q ../v-$v $v && (cd ../v-$v && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/install-$v.log" 2>&1; say "$v: $(git log -1 --format=%s $v | cut -c1-110), install exit $?"
    one "$ROOT/../v-$v/packages/web" $v-old $v
    (cd ../v-$v && git apply "$OUT/settings.diff" && pnpm --filter @omnitwin/types build) > "$OUT/laid-$v.log" 2>&1; code=$?; say "$v: settings laid over, exit $code"; [ $code = 0 ] || { rc=1; tail -5 "$OUT/laid-$v.log" | sed 's/^/LAB   /'; }
    LAB_MARKS=steady one "$ROOT/../v-$v/packages/web" $v-steady $v; LAB_MARKS=theirs one "$ROOT/../v-$v/packages/web" $v-theirs $v; LAB_MARKS=none one "$ROOT/../v-$v/packages/web" $v-no-marks $v
    if [ -n "$prev" ]; then
      for kind in old theirs steady no-marks; do names "$kind $prev to $v" $prev-$kind $v-$kind; done
      for kind in old steady; do node "$LAB/routes.mjs" "$kind-$prev" "$ROOT/../dist-$prev-$kind" "$ROOT/../dist-$v-$kind" || rc=1; done
    fi; prev=$v
  done
  node "$LAB/styles.mjs" "$ROOT/../dist-$prev-old" "$OUT/chunks-$prev-old.json" "$ROOT/../dist-$prev-steady" "$OUT/chunks-$prev-steady.json" || { rc=1; say "styles: NOT AS WANTED"; }
  # That check goes by the lists of modules. In the files themselves: the page's own two sheets are in none of them.
  for b in old steady; do for f in $(grep -oE 'assets/[A-Za-z0-9_-]+\.css' "$ROOT/../dist-$prev-$b/index.html" | awk '!s[$0]++'); do
    t=$ROOT/../dist-$prev-$b/$f; own=$(grep -oF '#vv-bootstrap' "$t" | wc -l); say "as built, $b, $f: $(grep -oF '@font-face' "$t" | wc -l) typefaces, $(grep -oE '\.vv-arrival\{' "$t" | wc -l) times the arrival, $own of the page's own rules"; [ "$own" = 0 ] || rc=1
  done; done
  # Two other sheets of the entry turned round: the check must see it, beside the one move that it names.
  node -e 'const fs = require("fs"); const [from, to] = process.argv.slice(1); const all = JSON.parse(fs.readFileSync(from, "utf8")); const e = all.find((c) => c.entry);
    const at = e.modules.flatMap(([id], i) => (id.endsWith(".css") && !id.includes("?") ? [i] : [])).slice(-2); if (at.length < 2) throw new Error("the entry has no two sheets");
    [e.modules[at[0]], e.modules[at[1]]] = [e.modules[at[1]], e.modules[at[0]]]; fs.writeFileSync(to, JSON.stringify(all));' "$OUT/chunks-$prev-steady.json" "$OUT/chunks-turned.json" || rc=1
  node "$LAB/styles.mjs" "$ROOT/../dist-$prev-old" "$OUT/chunks-$prev-old.json" "$ROOT/../dist-$prev-steady" "$OUT/chunks-turned.json" > "$OUT/styles-turned.log" 2>&1; code=$?
  say "PLANT two other sheets turned round: exit $code (want 1)"; grep -a "ANOTHER ORDER" "$OUT/styles-turned.log" | head -1 | sed 's/^LAB/LAB     red:/'; { [ $code = 1 ] && grep -qa "ANOTHER ORDER" "$OUT/styles-turned.log"; } || rc=1
  # Why the order of the two that changed places decides nothing, read from their rules; and that this reading can say the opposite.
  node "$LAB/cascade.mjs" packages/web src/components/shared/RouteArrival.css src/styles/fonts/site-slim.css || { rc=1; say "the order of the two sheets: NOT AS WANTED"; }
  node "$LAB/cascade.mjs" packages/web src/components/shared/RouteArrival.css 'index.html#1' > "$OUT/cascade-own.log" 2>&1; code=$?; tail -1 "$OUT/cascade-own.log"; say "the same reading of two sheets that do share rules: exit $code (want 1)"; [ $code = 1 ] || rc=1;;
styles)
  # The order in which a page gets its style sheets, on the site as it is and as this change makes it. Every pair that changed places is read
  # for whether two of its rules could ever meet on one element and say something different: only then does the order decide anything.
  git worktree add -q ../before "$BASE" && (cd ../before && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/install-before.log" 2>&1; say "the code before: $(git -C ../before rev-parse --short HEAD), install exit $?"
  one "$ROOT/../before/packages/web" before $A; LAB_MARKS=steady one "$ROOT/packages/web" after $A
  node "$LAB/styles.mjs" "$ROOT/../dist-before" "$OUT/chunks-before.json" "$ROOT/../dist-after" "$OUT/chunks-after.json" "$OUT/turned.json" > "$OUT/styles.log" 2>&1 || { rc=1; say "styles: NOT AS WANTED"; }
  grep -aE "changed places|more:|the page itself opens|have their sheets|read twice" "$OUT/styles.log" | head -70
  decides() { node "$LAB/cascade.mjs" packages/web "$1" "$2" > "$OUT/cascade.log" 2>&1; local code=$?; tail -2 "$OUT/cascade.log"; say "could the order of $1 and $2 decide anything: exit $code (want $3)"; [ $code = "$3" ] || rc=1; }
  while IFS=$'\t' read -r a b; do [ -n "$a" ] && decides "$a" "$b" 0; done < <(node -e 'for (const [a, b] of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))) console.log(a + "\t" + b);' "$OUT/turned.json")
  # That both readings can say the opposite: two other sheets of the entry turned round are seen, and sheets that do share rules are named.
  node -e 'const fs = require("fs"); const [from, to, names] = process.argv.slice(1); const all = JSON.parse(fs.readFileSync(from, "utf8")); const e = all.find((c) => c.entry);
    const at = e.modules.flatMap(([id], i) => (id.endsWith(".css") && !id.includes("?") ? [i] : [])).slice(-2); if (at.length < 2) throw new Error("the entry has no two sheets");
    fs.writeFileSync(names, JSON.stringify(at.map((i) => e.modules[i][0].replace(/^packages\/web\//, "")))); [e.modules[at[0]], e.modules[at[1]]] = [e.modules[at[1]], e.modules[at[0]]]; fs.writeFileSync(to, JSON.stringify(all));' "$OUT/chunks-after.json" "$OUT/chunks-turned.json" "$OUT/turned-names.json" || rc=1
  node "$LAB/styles.mjs" "$ROOT/../dist-before" "$OUT/chunks-before.json" "$ROOT/../dist-after" "$OUT/chunks-turned.json" "$OUT/turned-again.json" > "$OUT/styles-turned.log" 2>&1
  node -e 'const read = (f) => JSON.parse(require("fs").readFileSync(f, "utf8")); const [was, now, names] = process.argv.slice(1).map(read); const has = (l) => l.some((p) => p.includes(names[0]) && p.includes(names[1]));
    console.log(`LAB PLANT ${names.join(" and ")} turned round: ${has(now) !== has(was) ? "seen" : "NOT SEEN"}`); process.exit(has(now) !== has(was) ? 0 : 1);' "$OUT/turned.json" "$OUT/turned-again.json" "$OUT/turned-names.json" || rc=1
  decides src/components/shared/RouteArrival.css 'index.html#1' 1; decides src/lib/new-page.css src/global.css 0;;
browser-added)
  # The real site with one page more, and with one part that two older pages begin to share; then the same code in another folder; then a report.
  for kind in steady theirs no-marks; do
    export LAB_MARKS=${kind/no-marks/none}; one "$ROOT/packages/web" $kind $A; LAB_ADD=page one "$ROOT/packages/web" $kind-page $A; LAB_ADD=part one "$ROOT/packages/web" $kind-part $A
    names "$kind, a page added" $kind $kind-page; names "$kind, a shared part added" $kind $kind-part
  done; export LAB_MARKS=steady
  git worktree add -q ../elsewhere/another/folder HEAD && (cd ../elsewhere/another/folder && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/install-elsewhere.log" 2>&1; one "$ROOT/../elsewhere/another/folder/packages/web" elsewhere $A
  names "steady, built in another folder" steady elsewhere; if diff -rq "$ROOT/../dist-steady/assets" "$ROOT/../dist-elsewhere/assets" > "$OUT/elsewhere.txt"; then say "another folder: every file the same"; else say "another folder: $(wc -l < "$OUT/elsewhere.txt") files differ"; rc=1; fi
  LAB_MAPS=1 LAB_THROW=1 VITE_SENTRY_DSN=http://public@127.0.0.1:4318/1 one "$ROOT/packages/web" report $A
  cd packages/web; timeout 120 node "$LAB/report.mjs" "$ROOT/../dist-report" || { rc=1; say "report: NOT AS WANTED"; }; cd "$ROOT";;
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
