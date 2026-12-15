#!/usr/bin/env bash
# The same generated sessions with the live client that reads only when behind, on the change and on the default
# branch's store. Then the first half of the whole web suite.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/saved-layout-content.ts"
CLIENT=packages/web/src/lib/layout-live/live-client.ts
# The live client that reads only when behind, as its own lab commit on the public repository holds it.
NEW_CLIENT_AT=5bc1984f1caf3f3c282de8da2e96754a7ea765e2
SESSIONS=src/lib/layout-live/__tests__/live-refused-save-sessions.test.ts
lab_old "$NEW_CLIENT_AT" "$CLIENT"
lab_step sessions-with-the-new-live-client a-thousand-sessions-of-each-kind packages/web timeout 2400 npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$MASTER" $BEFORE
lab_old "$NEW_CLIENT_AT" "$CLIENT"
lab_step sessions-on-the-default-branch-with-the-new-live-client a-thousand-sessions-of-each-kind packages/web timeout 2400 npx vitest run --reporter=verbose "$SESSIONS"
lab_note "the whole web suite, first half"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
