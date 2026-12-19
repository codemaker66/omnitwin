#!/usr/bin/env bash
# This head as code: the web package's lint and typecheck; the planner's named cases whole, the rules of its own
# pieces and the store suites beside them; and the generated sessions file as CI runs it (its 80 sessions and the
# seven that once ended wrong), every step exiting 0. Then each rule this round adds taken out alone, the cases named
# for it failing; and this round's cases on the heads before them, failing.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
BEFORE_REMOVALS=39ff06cd041470c8913b73015290ec3d27f63cee
WEB=packages/web/src
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
RULES="$S/lib/__tests__/unheard-save.test.ts $S/lib/__tests__/replacement-identity.test.ts $S/lib/__tests__/name-based-uuid.test.ts"
STORE="$S/stores/__tests__/editor-store-leaving.test.ts $S/stores/__tests__/editor-store-conflict-choice.test.ts $S/stores/__tests__/editor-store-live.test.ts"
KEPT="a table a colleague keeps, which the person had put back with Undo and taken away again before any save sent it"
LANDS="lands on the colleague's row when the person then puts it back with Undo"
REMOVED="a table the person took away, the save's answer lost, that a newer copy still holds"
PUT_BACK="stays when the colleague put it back with Undo under its own id"
UNKNOWN="stays on the person's page when two or more saves came since"
ONE_SINCE="is taken away again when one other save is all that came since"
mkdir -p "$LAB_OUT/notes"
lab_note "this head: every step exits 0"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose $RULES
lab_step store-suites - packages/web npx vitest run --reporter=verbose $STORE
lab_step sessions-as-ci-runs-them - packages/web env LAB_VARIANT=ci-default npx vitest run --reporter=verbose "$SESSIONS"
lab_note "each rule taken out alone: every step below fails, on the cases named for it"
lab_step identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_step step-back-beside-the-row a-step-back-beside-the-colleagues-row packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LANDS"
lab_step removal-sent-again-over-a-put-back a-removal-sent-again-over-a-table-put-back packages/web npx vitest run --reporter=verbose "$NAMED" -t "$PUT_BACK|$UNKNOWN"
lab_step removal-given-up-one-revision-on a-removal-given-up-one-revision-on packages/web npx vitest run --reporter=verbose "$NAMED" -t "$ONE_SINCE"
lab_note "this round's cases on the heads before them: both steps below fail (the kept table on four cases; the removals on the first and the third)"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step kept-cases-on-the-head-before - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_old "$BEFORE_REMOVALS" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step removal-cases-on-the-head-before-them - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$REMOVED"
