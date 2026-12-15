#!/usr/bin/env bash
# Whose table is it, and what a person put back: sixteen named cases on the change, on the default branch and with
# two repairs; the committed cases with each repair; and what the look costs in a room of five hundred chairs.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/lib/saved-layout-content.ts"
NAMED=src/lib/layout-live/__tests__/zz-lab-named-cases.test.ts
COMMITTED="src/lib/layout-live/__tests__/live-unheard-save.test.ts src/lib/__tests__/unheard-save.test.ts src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts"
probe() { lab_probe named-cases.test.ts "packages/web/$NAMED"; }
lab_note "the named cases, version by version"
probe
lab_step named-cases-on-the-change - packages/web env LAB_VARIANT=the-change npx vitest run --reporter=verbose "$NAMED"
probe
lab_old "$MASTER" $BEFORE
lab_step named-cases-on-the-default-branch - packages/web env LAB_VARIANT=the-default-branch npx vitest run --reporter=verbose "$NAMED"
probe
lab_step named-cases-someone-else-made-it repaired-someone-else-made-it packages/web env LAB_VARIANT=someone-else-made-it npx vitest run --reporter=verbose "$NAMED"
probe
lab_step named-cases-only-a-sure-save repaired-only-a-sure-save-moves-a-row packages/web env LAB_VARIANT=only-a-sure-save npx vitest run --reporter=verbose "$NAMED"
lab_note "the committed cases with each repair"
lab_step committed-someone-else-made-it repaired-someone-else-made-it packages/web npx vitest run --reporter=verbose $COMMITTED
lab_step committed-only-a-sure-save repaired-only-a-sure-save-moves-a-row packages/web npx vitest run --reporter=verbose $COMMITTED
lab_note "five hundred chairs"
lab_probe cost-of-the-look.test.ts packages/web/src/lib/__tests__/zz-lab-cost-of-the-look.test.ts
lab_step cost-of-the-look - packages/web npx vitest run --reporter=verbose src/lib/__tests__/zz-lab-cost-of-the-look.test.ts
