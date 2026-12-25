#!/usr/bin/env bash
# The tour's own rules (lint, tests), then phones, in turns: a line that breaks or hangs, somebody who does not wait, walks; and the change with one thing done otherwise.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
cd "$WEB" || exit 1
timed timeout 200 npx eslint src/twin/TwinViewer.tsx src/twin/pano-bytes.ts src/twin/useTwinPrefetch.ts src/twin/useEquirectTexture.ts src/twin/useTwinWalk.ts src/twin/__tests__/pano-bytes.test.ts src/twin/__tests__/TwinViewer.line.test.tsx src/twin/__tests__/useEquirectTexture.test.ts 2>&1 | tail -30
timed timeout 300 npx vitest run src/twin 2>&1 | grep -E "FAIL|Error:|Test Files|Tests |❯ src|Unhandled" | tail -40
timed chromium_in || exit 1
for v in before after arrive drop early; do built $v || exit 1; done
pictures || exit 1
{ for v in before after; do line $v phone 1 --bad=cut; line $v phone 1 --bad=hang; done; } | timed goes 2 1100
{ for v in before after; do line $v phone 1 --bad=portal; done; } | timed goes 1 1100
{ for v in before after; do line $v phone 9 "--shots --steps=3"; done; line after phone 1 --bad=missing; } | timed goes 1 1100
{ for go in 1 2 3 4 5; do
  for v in before after; do line $v phone $go "$([ $go = 1 ] && echo --again)"; line $v oldphone $go --steps=6; done
  [ $go -le 3 ] && for v in before after arrive early; do line $v oldphone $go --bad=rush; line $v phone $go --bad=rush; done
  [ $go -le 3 ] && for v in drop early arrive; do line $v phone $go; done
  [ $go -le 2 ] && for v in drop early arrive; do line $v oldphone $go --steps=6; done
done; } | timed goes 3 1120
node "$LAB/sum.mjs" "$LAB/results"
