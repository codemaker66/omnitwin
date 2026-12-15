#!/usr/bin/env bash
# The generated sessions, a thousand of each kind of one planner beside a colleague's saves and two hundred of two
# planners together, on the change and on the default branch's store, both with the live client of today. Each
# step prints one summary line per kind.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
BEFORE="packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/saved-layout-content.ts"
SESSIONS=src/lib/layout-live/__tests__/live-refused-save-sessions.test.ts
lab_step sessions-on-the-change a-thousand-sessions-of-each-kind packages/web timeout 2400 npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$MASTER" $BEFORE
lab_step sessions-on-the-default-branch a-thousand-sessions-of-each-kind packages/web timeout 2400 npx vitest run --reporter=verbose "$SESSIONS"
