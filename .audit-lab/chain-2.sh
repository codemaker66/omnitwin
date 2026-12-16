#!/usr/bin/env bash
# The board's and the sheet's new and changed cases on the default branch's code (every case run there must fail),
# then the web typecheck, eslint on the web files the change touches, and the web tests that walk the source tree.
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
BOARD=src/__tests__/EventDayOpsPage.test.tsx
TICKS="src/lib/__tests__/progress-sync-queue.test.ts src/pages/__tests__/HallkeeperPage.offline-queue.test.tsx"
NEW_CASES="staff's own words|person signed in now|answer never came|without its id|under whoever signs in next|an id of its own|second press of the same words"
lab_note "the new and changed board cases on the default branch's code: all eight must fail"
lab_old "$BEFORE" packages/web/src/pages/EventDayOpsPage.tsx packages/web/src/api/event-day-ops.ts packages/web/src/api/client.ts
lab_step board-cases-before - packages/web npx vitest run --reporter=verbose "$BOARD" -t "$NEW_CASES"
lab_note "the sheet's 403 cases on the default branch's tick queue: both must fail"
lab_old "$BEFORE" packages/web/src/lib/progress-sync-queue.ts
lab_step sheet-cases-before - packages/web npx vitest run --reporter=verbose $TICKS -t "person signed in now"
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/pages/EventDayOpsPage.tsx src/api/event-day-ops.ts src/api/client.ts src/lib/progress-sync-queue.ts "$BOARD" $TICKS
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
