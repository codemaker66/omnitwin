#!/usr/bin/env bash
# Each of the planner's rules taken out alone: the cases named for it must fail. Then the change as code: both
# typechecks, eslint on what changed, the tests that walk the web and API source trees, and the tooling
# tests.
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
NAMED=src/lib/layout-live/__tests__/piece-identity.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
OVER=src/lib/layout-live/__tests__/changed-over-colleague.test.ts
LEAVING=src/stores/__tests__/editor-store-leaving.test.ts
GUEST=src/stores/__tests__/editor-store-guest-notes.test.ts
SLATE=src/components/planner-chrome/__tests__/slate-refused-clear.test.tsx
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_note "the planner's rules taken out one at a time: every step below must fail"
lab_step no-identity-sent no-identity-sent packages/web npx vitest run "$NAMED"
lab_step no-identity-sent-generated no-identity-sent packages/web env LAB_SESSIONS=60 npx vitest run "$SESSIONS"
lab_step copy-not-read a-newer-copy-not-read-for-own-pieces packages/web npx vitest run "$NAMED"
lab_step nothing-remembered no-unanswered-save-remembered packages/web npx vitest run "$NAMED"
lab_step sent-twice-forgotten a-save-sent-twice-forgotten packages/web npx vitest run "$NAMED" "$RULES"
lab_step removed-row-back-as-itself a-row-an-unanswered-save-removed-brought-back-as-itself packages/web npx vitest run "$NAMED"
lab_step put-back-row-under-a-new-identity a-row-brought-back-sent-under-a-new-identity packages/web npx vitest run "$NAMED"
lab_step move-put-back-forgotten a-move-put-back-forgotten packages/web npx vitest run "$NAMED" "$RULES"
lab_step proven-save-read-piece-by-piece a-proven-save-not-read-as-its-answer packages/web npx vitest run "$NAMED" "$RULES"
lab_step untouched-piece-confirmed-as-the-row an-untouched-piece-confirmed-as-the-row packages/web npx vitest run "$RULES"
lab_step document-given-the-row the-document-given-the-row packages/web npx vitest run "$NAMED"
lab_step answered-piece-made-here an-answered-piece-still-counts-as-made-here packages/web npx vitest run "$NAMED"
lab_step answered-piece-made-here-generated an-answered-piece-still-counts-as-made-here packages/web env LAB_SESSIONS=60 npx vitest run "$SESSIONS"
lab_step answer-fails-by-itself-generated an-answer-that-fails-by-itself packages/web env LAB_SESSIONS=20 npx vitest run "$SESSIONS"
lab_step confirmed-row-for-proof a-confirmed-row-taken-for-proof packages/web npx vitest run "$RULES"
lab_step hidden-note-as-sent a-hidden-note-taken-as-sent packages/web npx vitest run "$RULES" "$GUEST" "$SLATE"
lab_step hidden-note-copy-as-own-save a-copy-hiding-a-note-taken-as-own-save packages/web npx vitest run "$GUEST"
lab_step kept-work-without-identities kept-work-judged-without-its-identities packages/web npx vitest run "$NAMED" "$LEAVING"
lab_step identities-not-on-the-device identities-not-kept-on-the-device packages/web npx vitest run "$NAMED" "$LEAVING"
lab_step own-save-taken-as-theirs an-own-save-not-taken-as-its-answer packages/web npx vitest run "$NAMED"
lab_step selection-left a-selection-left-on-the-local-id packages/web npx vitest run "$NAMED"
lab_step held-drag-left a-held-drag-not-told packages/web npx vitest run "$NAMED"
lab_step room-not-told the-room-not-told packages/web npx vitest run "$NAMED"
lab_step typed-words-left words-being-typed-not-told packages/web npx vitest run "$NAMED"
lab_step over-a-colleague-rule-out over-a-colleague-rule-taken-out packages/web npx vitest run "$OVER" src/lib/layout-live/__tests__/live-document.test.ts
lab_step every-edit-put-back-counts every-edit-put-back-counts packages/web npx vitest run "$OVER"
lab_step taken-identity-not-given-up a-taken-identity-not-given-up packages/web npx vitest run "$NAMED"
lab_step taken-identity-not-given-up-generated a-taken-identity-not-given-up packages/web env LAB_SESSIONS=60 npx vitest run "$SESSIONS"
lab_step taken-identity-without-end a-taken-identity-asked-for-without-end packages/web timeout 300 npx vitest run "$NAMED" -t "is asked for anew once a save"
lab_step placed-piece-named-by-both a-placed-piece-still-named-by-its-identity packages/web npx vitest run "$GUEST" -t "places a piece placed after the conflict once"
lab_note "the change as code"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step web-source-walking - packages/web npx vitest run $WALKERS
API_WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|walkSync|readFileSync\(" HEAD -- packages/api/src/__tests__ | grep -E "\.test\.ts$" | grep -v -- "-postgres\.test\.ts$" | sed 's|^HEAD:packages/api/||' | tr '\n' ' ')
lab_note "the API tests that read or walk its sources: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walking - packages/api npx vitest run $API_WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
