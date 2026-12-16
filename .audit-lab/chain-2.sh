#!/usr/bin/env bash
# One fault planted for each rule, each run against the case named for it (every fault step must fail), the
# guard's list of what it leaves for the owner included; then
# the web typecheck and eslint on every web file the change touches (both exit 0).
set -u
. .audit-lab/lib.sh
BASE=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942

lab_note "one fault planted for each rule: every step must fail, on the case named"
lab_step threshold-fault tape-threshold-back-in-the-library packages/web npx vitest run src/lib/__tests__/measurement.test.ts -t "never a threshold"
lab_step exit-words-fault tape-speaks-an-exit-verdict packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_step exit-words-spoken-fault tape-speaks-an-exit-verdict packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "shows and speaks its length"
lab_step label-colour-fault tape-label-red-when-short packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "looks the same whatever its length"
lab_step line-colour-fault tape-line-green-or-red-by-length packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "looks the same whatever its length"
lab_step tool-out-of-guard-fault tape-tool-out-of-the-guard packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "reads the tape and its library"
lab_step library-out-of-guard-fault tape-library-out-of-the-guard packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "reads the tape and its library"
lab_step gangway-words-fault tape-says-a-gangway-is-too-narrow packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_step solver-unlisted-fault solver-wording-off-the-owners-list packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_step solver-changed-fault solver-wording-changed-under-the-list packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "leaves to the owner only verdicts that are still there"

lab_note "the web package: both steps exit 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
CHANGED=""
if git fetch --quiet --depth=1 origin "$BASE"; then
  CHANGED=$(git diff --name-only FETCH_HEAD HEAD -- packages/web | grep -E '\.(ts|tsx)$' | sed 's|^packages/web/||' | tr '\n' ' ')
fi
lab_note "web files the change touches: $(echo $CHANGED | wc -w)"
if [ -n "$CHANGED" ]; then
  lab_step web-eslint-changed - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $CHANGED
else
  lab_note "the changed files could not be listed against ${BASE:0:9}: eslint did not run"
fi
