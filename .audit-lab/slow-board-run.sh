#!/usr/bin/env bash
# One case of the Diary board's test file, on a board that shows what the page hands it 40 ms late. Run from the
# repository root: bash .audit-lab/slow-board-run.sh "<part of the case's name>"
set -u
cd packages/web || exit 3
node ../../.audit-lab/make-slow-board-copy.mjs || exit 3
npx vitest run --reporter=verbose src/pages/diary/__tests__/zz-lab-slow-board.test.tsx -t "$1"
