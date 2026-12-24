#!/usr/bin/env bash
# The page cases that a pretended busy machine showed: three times on that machine, three times without the pretence,
# and each page's mend taken out again, where its case must be red.
set -uo pipefail
cd packages/web
V="node node_modules/vitest/vitest.mjs run"; OUT=../../lab-out; bad=0
FIRST="src/components/editor/cockpit/__tests__/WhenRibbon.room-and-seen.test.tsx src/components/dashboard/__tests__/EnquiriesView.test.tsx src/pages/__tests__/ClientEventPage.requests.test.tsx src/components/guest-list/__tests__/BulkPhotoMatch.test.tsx src/pages/hallkeeper/__tests__/DayBoardSuppliers.test.tsx src/pages/hallkeeper/lib/__tests__/use-supplier-arrivals.test.tsx"
SECOND="src/components/editor/cockpit/__tests__/CockpitBottom.test.tsx src/components/dashboard/__tests__/ReviewsView.test.tsx src/pages/diary/__tests__/DiaryBoardPage.test.tsx src/components/editor/__tests__/VisitorPlanLinkActions.test.tsx src/__tests__/ProposalPage.test.tsx"
times() { # times <name> <how often> <words before the files> <files>
  local name=$1 often=$2 how=$3; shift 3
  for n in $(seq "$often"); do
    $V $how --reporter=json --outputFile=$OUT/$name-$n.json "$@" > $OUT/$name-$n.log 2>&1; local e=$?
    node ../../.checks-lab/red.mjs $OUT/$name-$n.json /dev/null | sed "s/^/LAB $name $n: /"; echo "LAB $name $n ended with $e after ${SECONDS}s"
    [ $e -eq 0 ] || { bad=1; grep -A 12 -E "Unhandled|Error:" $OUT/$name-$n.log | head -40 | sed 's/^/LAB   /'; }
  done
}
taken_out() { # each mend out of its page, one by one: its own case must be red
  for n in $(node ../../.checks-lab/take-out.mjs list); do
    LINE=$(node ../../.checks-lab/take-out.mjs "$n") || { echo "LAB $n could not be taken out: $LINE"; bad=1; continue; }
    IFS='|' read -r PAGE TEST NAME <<< "$LINE"
    git show HEAD:packages/web/$PAGE > $OUT/kept.tsx
    $V --reporter=json --outputFile=$OUT/out-$n.json "$TEST" > $OUT/out-$n.log 2>&1; e=$?
    echo "LAB $n '$NAME' taken out of $PAGE: ended with $e (must not be 0)"; node ../../.checks-lab/red.mjs $OUT/out-$n.json /dev/null | sed "s/^/LAB $n: /"
    [ $e -ne 0 ] || bad=1
    cp $OUT/kept.tsx "$PAGE"; git diff --quiet -- "$PAGE" || { echo "LAB $PAGE was not put back"; bad=1; }
  done
}
WATCHING="src/pages/__tests__/ClientEventPage.requests.test.tsx src/components/guest-list/__tests__/BulkPhotoMatch.test.tsx src/pages/hallkeeper/__tests__/DayBoardSuppliers.test.tsx src/pages/hallkeeper/lib/__tests__/use-supplier-arrivals.test.tsx src/components/editor/__tests__/VisitorPlanLinkActions.test.tsx src/__tests__/ProposalPage.test.tsx"
case "$1" in
busy-1) times busy 3 "--config vitest.busy.config.ts" $FIRST ;;
busy-2) times busy 3 "--config vitest.busy.config.ts" $SECOND ;;
taken-out) taken_out ;;
again)
  # The watch of the new cases was mended: the six files that use it, on a quick machine and on the busy one, then each mend taken out.
  (cd ../.. && pnpm --filter @omnitwin/web run typecheck > lab-out/types.log 2>&1); t=$?
  node ./node_modules/eslint/bin/eslint.js src/test/each-drawing.ts > $OUT/lint.log 2>&1; l=$?
  tail -n 25 $OUT/types.log | sed 's/^/LAB /'; tail -n 25 $OUT/lint.log | sed 's/^/LAB /'; echo "LAB types $t lint $l after ${SECONDS}s"; bad=$((t + l))
  times plain 2 "" $WATCHING
  times busy 1 "--config vitest.busy.config.ts" $WATCHING
  taken_out ;;
check)
  # The lab's own two files are not part of the change.
  rm -f vitest.busy.config.ts src/test/busy-machine.setup.ts
  (cd ../.. && pnpm --filter @omnitwin/web run typecheck > lab-out/types.log 2>&1); t=$?
  node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js $(git diff --name-only --diff-filter=AM --relative origin/master -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts') > $OUT/lint.log 2>&1; l=$?
  tail -n 25 $OUT/types.log | sed 's/^/LAB /'; tail -n 25 $OUT/lint.log | sed 's/^/LAB /'; echo "LAB types $t lint $l after ${SECONDS}s"; bad=$((t + l))
  times plain 3 "" $FIRST $SECOND
  # The neighbours that draw the same pages.
  times beside 1 "" $(git ls-files 'src/**/*.test.tsx' 'src/**/*.test.ts' | grep -E "/(ClientEventPage|ClientHomePage|ClientRequests|DayBoard|GuestListPage|BulkPhoto|PlanViewPage|VisitorPlan|use-visitor-plan|ProposalPage|RoomLayoutTimeline|layout-timeline|CockpitBottom)[A-Za-z.-]*\.test\.tsx?$")
  ;;
esac
exit $bad
