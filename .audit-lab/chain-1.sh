#!/usr/bin/env bash
# Two planners in one layout, each with the planner's own store, autosave and live client. Named cases of a table one
# takes away while the other moves it, and of a save refused twice; then generated sessions, with nobody answering the
# question a second refusal puts, and with each question answered. On the change, with the rule taken out that a piece
# taken away is no longer yielded, and on the code before this change.
set -u
. .audit-lab/lib.sh
OLD=ec5614608e5e99ece8aacd47d55ee7a91a506412
SRC="packages/web/src/lib/editor-history.ts packages/web/src/lib/action-log.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx"
CASES=src/lib/layout-live/__tests__/zz-lab-two-planners.test.ts
put() { lab_probe two-planners.test.ts "packages/web/$CASES"; }
put
lab_step named - packages/web env LAB_STEP=named npx vitest run "$CASES" -t "one planner takes away|refused twice"
put
lab_step generated - packages/web env LAB_STEP=generated npx vitest run "$CASES" -t "generated sessions"
lab_note "the rule taken out"
put
lab_step named-still-yielded taking-away-a-piece-leaves-it-yielded packages/web env LAB_STEP=named-still-yielded npx vitest run "$CASES" -t "one planner takes away|refused twice"
put
lab_step generated-still-yielded taking-away-a-piece-leaves-it-yielded packages/web env LAB_STEP=generated-still-yielded npx vitest run "$CASES" -t "generated sessions"
lab_note "the code before this change"
lab_old "$OLD" $SRC
put
lab_step named-before-the-change - packages/web env LAB_STEP=named-before-the-change npx vitest run "$CASES" -t "one planner takes away|refused twice"
lab_old "$OLD" $SRC
put
lab_step generated-before-the-change - packages/web env LAB_STEP=generated-before-the-change npx vitest run "$CASES" -t "generated sessions"
