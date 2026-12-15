#!/usr/bin/env bash
# A save refused in the live room: the named cases, the rules of the wait and the store's own cases, on the change
# with the live client of today and with the one that reads only when behind. Then the named cases on the store
# the change stands on and on the default branch's store, where every case of a planner in the room fails on
# being asked and the planner outside the room passes. Then the second half of the whole web suite.
set -u
. .audit-lab/lib.sh
. .audit-lab/beneath.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/saved-layout-content.ts"
CLIENT=packages/web/src/lib/layout-live/live-client.ts
# The live client that reads only when behind, as its own lab commit on the public repository holds it.
NEW_CLIENT_AT=5bc1984f1caf3f3c282de8da2e96754a7ea765e2
NAMED=src/lib/layout-live/__tests__/live-refused-save.test.ts
RULES=src/lib/layout-live/__tests__/refused-save.test.ts
STORE_CASES=src/stores/__tests__/editor-store-live.test.ts
lab_note "the change, with the live client of today"
lab_step named-cases - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_step rules-of-the-wait - packages/web npx vitest run --reporter=verbose "$RULES" "$STORE_CASES"
lab_note "the change, with the live client that reads only when behind"
lab_old "$NEW_CLIENT_AT" "$CLIENT"
lab_step named-cases-with-the-new-live-client - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_note "the code before: the store and the bridge this change stands on"
lab_beneath
lab_step named-cases-on-the-store-beneath - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_note "the code before: the default branch's store, bridge and saved-layout comparison"
lab_old "$MASTER" $BEFORE
lab_step named-cases-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_note "the whole web suite, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
