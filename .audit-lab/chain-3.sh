#!/usr/bin/env bash
# The Diary board's test file thirty times on its own, then the web package's typecheck and lint. Exits 0 when all pass.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/notes"
lab_note "the Diary board's test file, thirty runs one after another on its own; each run's output in notes/alone-run-N.txt"
lab_step alone-thirty-times - . bash .audit-lab/alone-repeats.sh
lab_note "counts: $(cat "$LAB_OUT/notes/alone-counts.txt" 2>/dev/null)"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-test-file - packages/web node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js src/pages/diary/__tests__/DiaryBoardPage.test.tsx
lab_step web-lint - . pnpm --filter @omnitwin/web lint
