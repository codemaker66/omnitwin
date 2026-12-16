#!/usr/bin/env bash
# Two tabs of one layout while saves fail. The named cases of the device copies and of bringing several back; the
# generated sessions of one person's two and three tabs, on this head, with today's three rules put back together,
# and with today's one-key rule alone; three faults the named cases must see; then the first half of the web suite.
set -u
. .audit-lab/lib.sh
S=src
KEPT=$S/stores/__tests__/editor-store-kept-copies.test.ts
DRAFTS=$S/lib/__tests__/anonymous-planner-draft.test.ts
NAMED="$DRAFTS $S/lib/__tests__/kept-copies.test.ts $S/lib/__tests__/planner-draft-storage.test.ts $KEPT $S/stores/__tests__/editor-store-conflict-choice.test.ts"
TABS=$S/lib/layout-live/__tests__/kept-copies-sessions.test.ts
lab_step device-copies-named - packages/web npx vitest run $NAMED
lab_step tabs-sessions-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=60 timeout 1500 npx vitest run "$TABS"
lab_note "today's rules put back: the sessions must fail, their failures gone tables of a tab"
lab_step tabs-sessions-todays-rules todays-rules-put-back packages/web env LAB_VARIANT=todays-rules LAB_SESSIONS=60 timeout 1500 npx vitest run "$TABS"
lab_step tabs-sessions-one-key every-page-writes-the-layout-key packages/web env LAB_VARIANT=one-key LAB_SESSIONS=60 timeout 1500 npx vitest run "$TABS"
lab_note "faults planted: each named step must fail"
lab_step one-key-named every-page-writes-the-layout-key packages/web npx vitest run $KEPT $DRAFTS $S/stores/__tests__/editor-store-conflict-choice.test.ts
lab_step only-the-oldest-named only-the-oldest-copy-comes-back packages/web npx vitest run $KEPT
lab_step carried-go-first-named carried-copies-go-before-this-page-keeps-its-own packages/web npx vitest run $KEPT $DRAFTS
lab_note "the whole web suite, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
