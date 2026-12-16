#!/usr/bin/env bash
# The suites beside the saving rules: a change made over a colleague's live change, the editor store's, the live
# room's, the bridge's and the device copy's; the pieces brought back (Keep mine, a copy that yields back to its row,
# an old id known again), each with its fault over its cases and over the sessions named for it; the replacement
# taken out over the sessions named for it; then the web typecheck, the web tests that walk the source tree, and the
# tooling tests.
set -u
. .audit-lab/lib.sh
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
SESSIONS=$S/lib/layout-live/__tests__/piece-identity-sessions.test.ts
CHOICE=$S/stores/__tests__/editor-store-conflict-choice.test.ts
LIVE=$S/stores/__tests__/editor-store-live.test.ts
lab_step changed-over-a-colleague - packages/web npx vitest run --reporter=verbose $S/lib/layout-live/__tests__/changed-over-colleague.test.ts $S/lib/layout-live/__tests__/live-document.test.ts
lab_step editor-store-suites - packages/web npx vitest run $S/stores/__tests__/editor-store
lab_step live-room-suites - packages/web npx vitest run $S/lib/layout-live/__tests__/live-client.test.ts $S/lib/layout-live/__tests__/live-document.test.ts $LIVE
lab_step bridge-and-device-copy-suites - packages/web npx vitest run $S/components/editor/__tests__/editor-bridge-autosave.test.ts $S/components/editor/__tests__/editor-bridge-leave.test.tsx $S/components/editor/__tests__/restored-work-autosave.test.tsx $S/lib/__tests__/anonymous-planner-draft.test.ts
lab_note "the pieces brought back and the replacements: every step below fails"
lab_step keep-mine-fresh-identity keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web npx vitest run $CHOICE $LIVE $NAMED -t "places again under its own id|kept their version"
lab_step keep-mine-fresh-identity-sessions keep-mine-brings-a-piece-back-under-a-fresh-identity packages/web env LAB_VARIANT=fresh-identity LAB_SESSIONS=1 timeout 600 npx vitest run "$SESSIONS"
lab_step old-id-not-known-again a-piece-back-under-its-old-id-is-known-by-the-one-between packages/web npx vitest run $CHOICE $LIVE
lab_step row-beside-its-copy a-yielded-row-stands-beside-its-own-copy packages/web npx vitest run $CHOICE $LIVE
lab_step row-beside-its-copy-sessions a-yielded-row-stands-beside-its-own-copy packages/web env LAB_VARIANT=beside-its-copy LAB_SESSIONS=1 timeout 600 npx vitest run "$SESSIONS"
lab_step random-replacement-sessions a-random-replacement-again packages/web env LAB_VARIANT=random-replacement LAB_SESSIONS=1 timeout 600 npx vitest run "$SESSIONS"
lab_note "the change as code: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step web-source-walking - packages/web npx vitest run $WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
