#!/usr/bin/env bash
# The web package's lint as its own script runs it, whole; the slate's refused-clear and leaving suites, which meet the
# store's answers to a save; then twenty thousand generated sessions twice more, with the judge's handling of a page
# whose reload could not read the layout taken out: in the turn only, and wholly. Both must fail.
set -u
. .audit-lab/lib.sh
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step slate-suites - packages/web npx vitest run src/components/planner-chrome/__tests__/slate-refused-clear.test.tsx src/components/planner-chrome/__tests__/slate-leaving.test.tsx
lab_note "the judge's reload taken out: both steps below fail"
lab_step sessions-acting-on-a-failed-reload a-failed-reload-is-acted-on packages/web env LAB_VARIANT=failed-reload-acted-on LAB_SESSIONS=10000 timeout 1000 npx vitest run --reporter=verbose "$SESSIONS"
lab_step sessions-never-reloading-a-failed-page a-failed-reload-never-reloaded-again packages/web env LAB_VARIANT=failed-reload-never-again LAB_SESSIONS=10000 timeout 1000 npx vitest run --reporter=verbose "$SESSIONS"
