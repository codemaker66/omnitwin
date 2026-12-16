#!/usr/bin/env bash
# Two tabs of one layout while saves fail. The new cases on this head; the named cases of the device copies and of
# bringing several back; the generated sessions of one person's two and three tabs, 600 seeds of each, judged by what
# each tab left standing on the last tab's screen (or, with a question there, on either version it offers), on this
# head, with today's three rules put back together, and with today's one-key rule alone; the faults the named cases
# must see, three of them for copies put together, each run over every new case so that only its own fails; a
# reader's case under its fault; then the first half of the web suite.
set -u
. .audit-lab/lib.sh
S=src
KEPT=$S/stores/__tests__/editor-store-kept-copies.test.ts
DRAFTS=$S/lib/__tests__/anonymous-planner-draft.test.ts
NAMED="$DRAFTS $S/lib/__tests__/kept-copies.test.ts $S/lib/__tests__/planner-draft-storage.test.ts $KEPT $S/stores/__tests__/editor-store-conflict-choice.test.ts"
TABS=$S/lib/layout-live/__tests__/kept-copies-sessions.test.ts
NEW_CASES="$S/stores/__tests__/editor-store-conflict-choice.test.ts $KEPT $S/stores/__tests__/editor-store-leaving.test.ts
 $S/components/planner-chrome/__tests__/slate-leaving.test.tsx $S/lib/__tests__/slate-save-state.test.ts
 $S/__tests__/save-error-toast-timeline.test.tsx $S/stores/__tests__/editor-store-history.test.ts"
READER=$S/stores/__tests__/zz-lab-never-discard-reader.test.ts
lab_step new-cases-this-head - packages/web npx vitest run $NEW_CASES
lab_step device-copies-named - packages/web npx vitest run $NAMED
lab_step tabs-sessions-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=600 timeout 1500 npx vitest run "$TABS"
lab_note "today's rules put back: the sessions must fail, their failures gone tables of a tab"
lab_step tabs-sessions-todays-rules todays-rules-put-back packages/web env LAB_VARIANT=todays-rules LAB_SESSIONS=600 timeout 1500 npx vitest run "$TABS"
lab_step tabs-sessions-one-key every-page-writes-the-layout-key packages/web env LAB_VARIANT=one-key LAB_SESSIONS=600 timeout 1500 npx vitest run "$TABS"
lab_note "faults planted: each named step must fail"
lab_step one-key-named every-page-writes-the-layout-key packages/web npx vitest run $KEPT $DRAFTS $S/stores/__tests__/editor-store-conflict-choice.test.ts
lab_step only-the-oldest-named only-the-oldest-copy-comes-back packages/web npx vitest run $KEPT
lab_step carried-go-first-named carried-copies-go-before-this-page-keeps-its-own packages/web npx vitest run $KEPT $DRAFTS
lab_note "copies put together: each fault over every new case, and only its own case fails"
lab_step copies-together-forgotten copies-together-forgotten-for-what-they-come-to packages/web npx vitest run $NEW_CASES
lab_step receipt-counts-the-sum the-receipt-counts-what-the-copies-come-to packages/web npx vitest run $NEW_CASES
lab_step notes-read-after-putting-together copies-put-together-before-their-notes-are-read packages/web npx vitest run $NEW_CASES
lab_probe never-discard-reader.test.ts "packages/web/$READER"
lab_step reader-copies-under-the-fault copies-together-forgotten-for-what-they-come-to packages/web npx vitest run "$READER" -t "together come back to where the older one started"
lab_note "the whole web suite, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
