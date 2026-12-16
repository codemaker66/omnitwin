#!/usr/bin/env bash
# The web on this change: its typecheck, the web package's own lint whole, the board's, the sheet's and the queue's
# suites and those beside them, a report the board queued read by the default branch's own issue schema, the web
# tests that walk the source tree, and the repository's tooling tests. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
BOARD=src/__tests__/EventDayOpsPage.test.tsx
SHEET=$(git ls-files 'packages/web/src/**/HallkeeperPage*.test.tsx' 'packages/web/src/**/progress-sync-queue*.test.ts' | sed 's|^packages/web/||' | tr '\n' ' ')
DEFAULT=b198ebd2aaa4b6c03fe1ff326f7f20ed4a1d5eff
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step board-suite - packages/web npx vitest run --reporter=verbose "$BOARD"
lab_step sheet-suites - packages/web npx vitest run --reporter=verbose $SHEET
lab_step queue-and-its-readers - packages/web npx vitest run --reporter=verbose src/lib/__tests__/event-day-offline-queue.test.ts src/components/requests/__tests__/SlotRequests.test.tsx src/pages/hallkeeper/__tests__/DayBoardPage.test.tsx src/pages/hallkeeper/lib/__tests__/use-slot-observations.test.tsx src/components/hallkeeper/__tests__/useHallkeeperContext.test.tsx src/components/hallkeeper/__tests__/KeepInView.test.tsx
lab_step client-suites - packages/web npx vitest run src/__tests__/api-client.test.ts src/api/__tests__/response-validation.test.ts src/api/__tests__/plan-claim-secret-header.test.ts

# The board's test reads a queued report with a word-for-word copy of the previous board's issue schema. For the
# next step only, that copy is replaced by the schema itself, taken from the default branch.
default_branch_schema() {
  if git fetch --quiet --depth=1 origin "$DEFAULT" \
    && git show FETCH_HEAD:packages/types/src/event-day-ops.ts > packages/types/src/zz-lab-default-branch-event-day-ops.ts \
    && node .audit-lab/default-branch-parser.mjs; then
    return 0
  fi
  LAB_NOT_TAKEN="the default branch's issue schema could not be put in the board's test"
  return 1
}
lab_note "a report this board queued, read by the default branch's own issue schema (${DEFAULT:0:9}), as a board from before issue ids reads it before it sends it: passes"
default_branch_schema
lab_step older-board-reads-the-queued-report - packages/web npx vitest run --reporter=verbose "$BOARD" -t "in the shape a page from before an issue's own id sends"

WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
