#!/usr/bin/env bash
# The same generated sessions of two people placing, moving and taking away their own tables on one grid, on four
# versions. One summary line each.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/lib/saved-layout-content.ts"
MOVING=src/lib/layout-live/__tests__/zz-lab-moving-sessions.test.ts
probe() { lab_probe moving-sessions.test.ts "packages/web/$MOVING"; }
probe
lab_step moving-sessions-on-the-change - packages/web env LAB_VARIANT=the-change timeout 600 npx vitest run --reporter=verbose "$MOVING"
probe
lab_old "$MASTER" $BEFORE
lab_step moving-sessions-on-the-default-branch - packages/web env LAB_VARIANT=the-default-branch timeout 600 npx vitest run --reporter=verbose "$MOVING"
probe
lab_step moving-sessions-someone-else-made-it repaired-someone-else-made-it packages/web env LAB_VARIANT=someone-else-made-it timeout 600 npx vitest run --reporter=verbose "$MOVING"
probe
lab_step moving-sessions-only-a-sure-save repaired-only-a-sure-save-moves-a-row packages/web env LAB_VARIANT=only-a-sure-save timeout 600 npx vitest run --reporter=verbose "$MOVING"
