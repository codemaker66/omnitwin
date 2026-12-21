#!/usr/bin/env bash
# The common parts of the search over every ordering of the planner's moves, with nothing yet that plays them. The new files of
# the search are linted and the web package typechecked; the unit tests of the pure parts pass (the key of a state, the verdict,
# the file of states a layer is handed on in, the shrinking of a losing string, the reader of module state, the inventory, the
# plugin that makes a module hand its state to a hook, the map of what a page can send, the gates and the counter of the rig).
# Then, with the search's own configuration, which the ordinary test run never sees: the inventory of the module state of the
# planner page (every top-level binding of every module the page loader can reach, each classed, none left out); the modules a
# page really loads set beside the closure found by reading, each handing the hook the state the inventory says it holds; and
# the inventory of what the page can send, every send and every way into the layout save mapped to a move of the colleague who
# is only a writer to the server, or to none with the reason. Then four planted faults, each of which makes one of those
# inventories fail: a new binding no one classed, a constant that something writes to, a send no one mapped, and a way into the
# layout save no one mapped.
set -u
. .audit-lab/lib.sh
FOLDER=src/lib/layout-live/__tests__/ordering-search
SEARCH="--config vitest.ordering-search.config.ts"
mkdir -p "$LAB_OUT/notes"
lab_note "this head: every step below down to the planted faults exits 0. The two inventory files run in the search's own configuration, whose setup needs a browser-like environment: each planted fault names the one case it must fail"
lab_step lint-of-the-new-files - packages/web npx eslint "$FOLDER" src/lib/layout-live/__tests__/stand-in-layout.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step unit-tests-of-the-pure-parts - packages/web npx vitest run --reporter=verbose "$FOLDER"
lab_step module-state-inventory - packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/module-state-inventory.search.ts"
lab_step modules-a-page-loads - packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/loaded-modules.search.ts"
lab_step send-path-inventory - packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/send-path-inventory.search.ts"
lab_note "a new top-level counter in a module of the page that no one classed: the step below MUST FAIL, naming it"
lab_step inventory-with-a-binding-no-one-classed a-new-binding-no-one-classed packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/module-state-inventory.search.ts" -t "is classed in full"
lab_note "a constant the list says is never written to, written to by a function of the page: the step below MUST FAIL, naming it"
lab_step inventory-with-a-constant-written-to a-constant-that-something-writes-to packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/module-state-inventory.search.ts" -t "is classed in full"
lab_note "a new send to the server that no one mapped: the step below MUST FAIL, naming it"
lab_step send-inventory-with-a-send-no-one-mapped a-send-no-one-mapped packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/send-path-inventory.search.ts" -t "is mapped in full"
lab_note "a new way into the layout save that no one mapped: the step below MUST FAIL, naming it"
lab_step send-inventory-with-a-way-in-no-one-mapped a-way-into-the-layout-save-no-one-mapped packages/web npx vitest run $SEARCH --reporter=verbose "$FOLDER/send-path-inventory.search.ts" -t "is mapped in full"
