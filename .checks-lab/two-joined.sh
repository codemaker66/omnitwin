#!/usr/bin/env bash
# Takes the files of the other open change (its public head) over this step's, shows that the result is the two joined, then types and tests.
set -u
OTHER=7c607c1229eb4adc1b3f0242c709c1b9cdcac0a5
PACKAGES=db81c7f0df3e38917c2d9bdf870d5f81032c53cd
git fetch --quiet origin "$OTHER" || { echo "the other change's head could not be fetched"; exit 1; }
mapfile -t files < .checks-lab/taken.txt
git archive "$OTHER" -- "${files[@]}" | tar -x || { echo "its files could not be taken"; exit 1; }
git add -A packages docs
tree=$(git write-tree); got=$(git rev-parse "$tree:packages")
echo "packages as joined: $got (looked for $PACKAGES)"
[ "$got" = "$PACKAGES" ] || { echo "NOT THE TWO JOINED"; exit 1; }
bad=0
pnpm --filter @omnitwin/types build || bad=1
echo "shared types built: $bad"
( cd packages/web && node --max-old-space-size=8192 ./node_modules/typescript/bin/tsc --noEmit ); t=$?; echo "types of the web app: exit $t"; [ $t = 0 ] || bad=1
( cd packages/api && node --max-old-space-size=8192 ./node_modules/typescript/bin/tsc --noEmit ); t=$?; echo "types of the API: exit $t"; [ $t = 0 ] || bad=1
( cd packages/web && node node_modules/vitest/vitest.mjs run src/pages/__tests__/HallkeeperPage.test.tsx src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx src/pages/hallkeeper/__tests__/DayBoardChangeover.test.tsx --maxWorkers=3 ); t=$?; echo "the three hallkeeper files: exit $t"; [ $t = 0 ] || bad=1
( cd packages/web && node node_modules/vitest/vitest.mjs run src/components/hallkeeper src/pages/hallkeeper src/components/shared src/pages/__tests__/Hallkeeper src/lib/__tests__/furniture --maxWorkers=4 ); t=$?; echo "the hallkeeper's pages and parts, the shared parts and the furniture's words: exit $t"; [ $t = 0 ] || bad=1
exit $bad
