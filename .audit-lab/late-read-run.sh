#!/usr/bin/env bash
# The default branch's case with the late-read variant added to it (a patch of the change's first commit), run on
# its own. From the repository root: bash .audit-lab/late-read-run.sh
set -u
git apply .audit-lab/late-read.patch || { echo "the patch does not apply to the default branch's test file"; exit 3; }
cd packages/web || exit 3
npx vitest run --reporter=verbose src/pages/diary/__tests__/DiaryBoardPage.test.tsx -t "holds a booking saved from the drawer"
