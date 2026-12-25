#!/usr/bin/env bash
# The tour's order test on this change and with nothing around the model; then phones before and after the change, in turns: a line that breaks, hangs or answers with a sign-in page, a missing picture, a broken model; an old phone on a weak line and a phone; somebody who does not wait.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
cd "$WEB" || exit 1
test_line() { timed timeout 100 npx vitest run src/twin/__tests__/TwinViewer.line.test.tsx src/components/__tests__/MeshErrorBoundary.test.tsx 2>&1 | grep -E "FAIL|Error:|Test Files|Tests " | sort -u | tail -20; }
echo "=== the order test on this change"; test_line
node "$LAB/variant.mjs" "$WEB" bare; echo "=== the same with nothing around the model: the cases about a model that does not come must fail"; test_line; twin_of HEAD
timed chromium_in || exit 1
for v in before after beside; do built $v || exit 1; done
pictures || exit 1
{ for v in before after; do line $v phone 1 --bad=cut; line $v phone 1 --bad=hang; line $v phone 1 --bad=modelpress; done; for go in 1 2; do line after phone $go --bad=portal; line before phone $go --bad=portal; done; } > "$LAB/logs/bad.txt"; grep -v portal "$LAB/logs/bad.txt" | timed goes 2 1050
{ grep portal "$LAB/logs/bad.txt"; line after phone 1 --bad=missing; } | timed goes 1 1050
{ for go in 1 2 3 4 5; do for v in before after; do line $v oldphone $go --steps=6; line $v phone $go "$([ $go = 1 ] && echo --again)"; done
  [ $go -le 2 ] && line beside oldphone $go --steps=6; [ $go -le 2 ] && for v in before after; do line $v phone $go --bad=rush; done; done; } | timed goes 2 1090
node "$LAB/sum.mjs" "$LAB/results"
