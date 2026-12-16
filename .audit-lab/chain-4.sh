#!/usr/bin/env bash
# Twenty thousand generated sessions of two people on one layout, on this head and on the pushed head's sources, the
# same seeds and the same judge, which now also fails a session that ends unsettled and reloads a page whose reload
# could not read the layout once its person's link is up. One summary line each, and up to forty failing sessions told.
set -u
. .audit-lab/lib.sh
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
WEB=packages/web/src
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step sessions-on-this-head - packages/web env LAB_VARIANT=this-head LAB_SESSIONS=10000 timeout 1250 npx vitest run --reporter=verbose "$SESSIONS"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/__tests__/stand-in-layout.ts"
lab_step sessions-on-the-pushed-sources - packages/web env LAB_VARIANT=pushed-sources LAB_SESSIONS=10000 timeout 1250 npx vitest run --reporter=verbose "$SESSIONS"
