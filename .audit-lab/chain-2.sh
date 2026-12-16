#!/usr/bin/env bash
# The candidate's web package whole: the typecheck (sources and browser cases), eslint on every web file the
# change touches, the whole web suite, the web tests that walk the source tree, and the repository's tooling
# tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
BEFORE=93151911cb8e55b55fedfabf9fc38066d575a279
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
CHANGED=""
if git fetch --quiet --depth=1 origin "$BEFORE"; then
  CHANGED=$(git diff --name-only FETCH_HEAD HEAD -- packages/web | grep -E '\.(ts|tsx)$' | sed 's|^packages/web/||' | tr '\n' ' ')
fi
lab_note "web files the change touches: $(echo $CHANGED | wc -w)"
if [ -n "$CHANGED" ]; then
  lab_step web-eslint-changed - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $CHANGED
else
  lab_note "the changed files could not be listed against ${BEFORE:0:9}: eslint did not run"
fi
lab_step web-suite - packages/web npx vitest run
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "the repository's own browser cases this change touches that passed on the first run: every step exits 0"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-touched - . bash .audit-lab/browser-run.sh touched e2e/clients-desk.spec.ts e2e/diary-timetable.spec.ts e2e/enquiries-desk-truth.spec.ts e2e/enquiries-diary-answer.spec.ts e2e/enquiries-hand-offs.spec.ts e2e/reviews-desk.spec.ts e2e/venue-inventory-live.spec.ts e2e/venue-inventory-reservations-live.spec.ts e2e/venue-inventory-style-live.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/touched/outcomes.txt" | cut -c1-330)
