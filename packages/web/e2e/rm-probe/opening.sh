#!/usr/bin/env bash
# Shard 8's real opening, the warm-up and its first two cases, with the warm-up of the arm's choosing.
# usage: opening.sh old|new label     (prints one RESULT line)
set -u
cp "e2e/rm-probe/warm-the-server.$1.ts" e2e/support/warm-the-server.ts
sed -i 's#from "../support/capture-launch.js"#from "./capture-launch.js"#' e2e/support/warm-the-server.ts
rm -rf test-results
rc=0
E2E_WARM_UP=1 pnpm exec playwright test e2e/amissing-book-integration.spec.ts e2e/plan-room-resolve-reduced-motion.spec.ts -g "blocked storage does not prevent starting|reduced motion: the resolve" --workers=1 --retries=0 --reporter=list > op.txt 2>&1 || rc=$?
sed -i 's/\x1b\[[0-9;]*[A-Za-z]//g' op.txt
warm=$(grep -a -o -E 'Warmed the development server[^;]*: [0-9.]+ s|The capture browser.s graphics[^.]*\.[0-9]* s\.|The capture browser.s graphics could not[^)]*\)' op.txt | tr '\n' ' ')
case=$(grep -a -E 'reduced motion: the resolve' op.txt | grep -a -o -E '(✓|✘|ok|x) .*\(([0-9.]+m?s)\)' | grep -a -o -E '\([0-9.]+m?s\)$' | tail -1)
dev=$(grep -a -o '"developing":[0-9null]*' op.txt | head -1 | cut -d: -f2)
echo "RESULT $2 warmup=$1 rc=$rc case=${case:-?} developing=${dev:-?} | $warm"
if [ $rc -ne 0 ]; then grep -a -E '^\s+Error:|expect\(' op.txt | head -3 | cut -c1-200; fi
cp "e2e/rm-probe/warm-the-server.new.ts" e2e/support/warm-the-server.ts; sed -i 's#from "../support/capture-launch.js"#from "./capture-launch.js"#' e2e/support/warm-the-server.ts
