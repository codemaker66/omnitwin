#!/usr/bin/env bash
# One quarter of the page tests on a pretended busy machine; what is red there runs again, three times, without the pretence.
set -uo pipefail
case "$1" in
check)
  # The lab's own two files are not part of the change.
  rm -f packages/web/vitest.busy.config.ts packages/web/src/test/busy-machine.setup.ts
  pnpm --filter @omnitwin/web run typecheck > lab-out/types.log 2>&1; t=$?
  cd packages/web
  node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js $(git diff --name-only --diff-filter=AM --relative origin/master -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts') > ../../lab-out/lint.log 2>&1; l=$?
  node node_modules/vitest/vitest.mjs run src/__tests__/browser-audit-colour.test.ts src/__tests__/browser-audit-controls.test.tsx > ../../lab-out/colour.log 2>&1; c=$?
  tail -n 15 ../../lab-out/types.log ../../lab-out/lint.log ../../lab-out/colour.log | sed 's/^/LAB /'; echo "LAB types $t lint $l colour $c"
  # The page's own fault with its mend taken out: the case must be red for it, and green again with the mend back.
  E=src/components/dashboard/EnquiriesView.tsx; T=src/components/dashboard/__tests__/EnquiriesKeptWork.test.tsx; cp $E ../../lab-out/kept.tsx
  sed -i '/const known = knownRef.current.get(row.id);/,+1d' $E; git diff --stat -- $E | sed 's/^/LAB taken out: /'
  node node_modules/vitest/vitest.mjs run $T > ../../lab-out/unmended.log 2>&1; u=$?
  cp ../../lab-out/kept.tsx $E; node node_modules/vitest/vitest.mjs run $T > ../../lab-out/mended.log 2>&1; m=$?
  grep -hE "FAIL|AssertionError|Tests " ../../lab-out/unmended.log ../../lab-out/mended.log | sort | uniq -c | sed 's/^/LAB /'
  echo "LAB without the mend $u (must not be 0), with it $m"; [ $u -ne 0 ] || u=99; [ $u -eq 99 ] || u=0
  # The same for the two staff pages whose press lost the keyboard: their focus moved after the drawing again.
  for P in TradesHallAssetStatusPage CaptureIntakePage; do
    cp src/pages/$P.tsx ../../lab-out/kept.tsx; sed -i 's/^  useLayoutEffect(/  useEffect(/' src/pages/$P.tsx; git diff --stat -- src/pages/$P.tsx | sed 's/^/LAB taken out: /'
    node node_modules/vitest/vitest.mjs run src/__tests__/$P.test.tsx > ../../lab-out/unmended-$P.log 2>&1; a=$?
    cp ../../lab-out/kept.tsx src/pages/$P.tsx; node node_modules/vitest/vitest.mjs run src/__tests__/$P.test.tsx > ../../lab-out/mended-$P.log 2>&1; b=$?
    grep -hE "FAIL|Tests " ../../lab-out/unmended-$P.log ../../lab-out/mended-$P.log | sort | uniq -c | sed 's/^/LAB /'
    echo "LAB $P without the mend $a (must not be 0), with it $b"; [ $a -ne 0 ] || u=$((u + 99)); m=$((m + b))
  done
  exit $((t + l + c + u + m)) ;;
browser-*)
  { cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > not-cpu.txt
  cd packages/web
  if [ "$1" = browser-1 ]; then node ../../.checks-lab/painted.mjs | sed 's/^/LAB /'; fi
  FILES=$(grep -lE "accessibility-audit|support/readability|unreadableText|unreadableOnPaper|edgeContrast|fillContrast|contrastBetween" e2e/*.spec.ts | grep -v production-live | sort)
  pnpm exec playwright test --test-list-invert=../../not-cpu.txt --shard="${1#browser-}/2" --update-snapshots=none --retries=0 --reporter=list $FILES > ../../lab-out/browser.log 2>&1; b=$?
  sed -E 's/\x1b\[[0-9;]*[mAK]//g' ../../lab-out/browser.log | grep -E "✘|passed|failed|skipped|offenders|\"selector\"|\"text\"|\"ratio\"|cannot read|:1\"|Error:" | head -150 | sed 's/^/LAB /'
  exit $b ;;
esac
cd packages/web
V="node node_modules/vitest/vitest.mjs run"
# Every page test, and the plain test files that draw something too.
DRAWN=$(git grep -lE "testing-library|renderHook|react-dom/client" -- 'src/**/*.test.ts'); echo "LAB plain test files that draw: $(echo "$DRAWN" | wc -l)"
$V --config vitest.busy.config.ts --shard="$1/4" --reporter=json --outputFile=../../lab-out/busy.json .test.tsx $DRAWN > ../../lab-out/busy.log 2>&1
echo "LAB busy run ended with $?"
node ../../.checks-lab/red.mjs ../../lab-out/busy.json ../../lab-out/red-files.txt | sed 's/^/LAB /'
if [ -s ../../lab-out/red-files.txt ]; then
  for n in 1 2 3; do
    $V --reporter=json --outputFile=../../lab-out/plain-$n.json $(cat ../../lab-out/red-files.txt) > ../../lab-out/plain-$n.log 2>&1
    echo "LAB plain run $n ended with $?"
    node ../../.checks-lab/red.mjs ../../lab-out/plain-$n.json /dev/null | sed "s/^/LAB plain $n: /"
  done
fi
exit 0
