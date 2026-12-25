#!/usr/bin/env bash
# Do the change's own rules hold (types, lint, the tour's tests), do the new tests fail on the tour of master, and is walking on a good line as quick as before?
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
cd "$WEB" || exit 1
timed timeout 300 npx tsc --noEmit -p . 2>&1 | tail -30
timed timeout 200 npx eslint src/twin/TwinViewer.tsx src/twin/pano-bytes.ts src/twin/useTwinPrefetch.ts src/twin/useEquirectTexture.ts src/twin/useTwinWalk.ts src/twin/__tests__/pano-bytes.test.ts src/twin/__tests__/TwinViewer.line.test.tsx src/twin/__tests__/useEquirectTexture.test.ts 2>&1 | tail -40
timed timeout 300 npx vitest run src/twin 2>&1 | tail -70
twin_of "$BASE_COMMIT"; git -C "$TENX_TREE" archive HEAD packages/web/src/twin/__tests__ | tar -x -C "$TENX_TREE"
echo "=== the new test of the order on the tour of master ==="; timed timeout 200 npx vitest run src/twin/__tests__/TwinViewer.line.test.tsx 2>&1 | grep -v "^$" | tail -90
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3; do for v in before after; do line $v office $go "--again $([ $go = 1 ] && echo --shots)"; line $v office $go --held; done; done; } | timed goes 1 1080
node "$LAB/sum.mjs" "$LAB/results"
