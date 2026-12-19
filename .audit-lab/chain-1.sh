#!/usr/bin/env bash
# This head as code: the web package's lint and typecheck; the planner's named cases whole, the rules of its own
# pieces and the store suites beside them, every step exiting 0. Then each of the two rules this round adds taken out
# alone, the cases named for it failing; and this round's cases on the sources of the head before it, failing.
set -u
. .audit-lab/lib.sh
BEFORE=5e32b2f7ab3df013971938d97355d0ded17054d7
WEB=packages/web/src
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
RULES="$S/lib/__tests__/unheard-save.test.ts $S/lib/__tests__/replacement-identity.test.ts $S/lib/__tests__/name-based-uuid.test.ts"
STORE="$S/stores/__tests__/editor-store-leaving.test.ts $S/stores/__tests__/editor-store-conflict-choice.test.ts $S/stores/__tests__/editor-store-live.test.ts"
KEPT="a table a colleague keeps, which the person had put back with Undo and taken away again before any save sent it"
LANDS="lands on the colleague's row when the person then puts it back with Undo"
lab_note "this head: every step exits 0"
lab_step web-lint - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-own-pieces - packages/web npx vitest run --reporter=verbose $RULES
lab_step store-suites - packages/web npx vitest run --reporter=verbose $STORE
lab_note "each rule taken out alone: both steps below fail, the first on four cases, the second on one"
lab_step identity-read-for-a-gone-piece an-identity-read-for-a-piece-the-page-no-longer-has packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
lab_step step-back-beside-the-row a-step-back-beside-the-colleagues-row packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LANDS"
lab_note "this round's four cases on the head before it (its store and its rules of unheard saves): the step below fails, on all four"
lab_old "$BEFORE" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_step new-cases-on-the-head-before - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$KEPT"
