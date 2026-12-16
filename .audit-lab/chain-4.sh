#!/usr/bin/env bash
# Each rule taken out alone: the cases named for it must fail. Then the change as code: both typechecks, eslint on what
# changed, the web and API tests that walk their source trees, and the tooling tests.
set -u
. .audit-lab/lib.sh
BATCH=src/__tests__/placed-object-batch-postgres.test.ts
NAMED=src/lib/layout-live/__tests__/piece-identity.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
OVER=src/lib/layout-live/__tests__/changed-over-colleague.test.ts
LEAVING=src/stores/__tests__/editor-store-leaving.test.ts
SESSIONS=src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
IDENTITY=(-t "identity its planner made")
lab_note "the API's rules taken out one at a time: every step below must fail"
lab_step api-identity-ignored a-new-piece-stored-under-an-id-of-the-databases packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-row-here-not-taken an-identity-standing-here-not-taken-for-that-row packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-other-layouts-row-taken an-identity-of-another-layout-taken-for-this-ones packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-existing-row-inserted-again an-identity-already-a-row-inserted-again packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-one-identity-twice one-identity-twice-stored-twice packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-answer-out-of-order new-pieces-answered-out-of-order packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-floor-rule-blind the-floor-rule-blind-to-identities packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
lab_step api-guest-held-note-shown a-guest-answer-showing-a-held-note packages/api npx vitest run "$BATCH" "${IDENTITY[@]}"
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
lab_step untouched-piece-keeps-its-state an-untouched-piece-not-given-its-row packages/web npx vitest run "$RULES"
lab_step kept-work-without-identities kept-work-judged-without-its-identities packages/web npx vitest run "$NAMED" "$LEAVING"
lab_step identities-not-on-the-device identities-not-kept-on-the-device packages/web npx vitest run "$NAMED" "$LEAVING"
lab_step own-save-taken-as-theirs an-own-save-not-taken-as-its-answer packages/web npx vitest run "$NAMED"
lab_step selection-left a-selection-left-on-the-local-id packages/web npx vitest run "$NAMED"
lab_step held-drag-left a-held-drag-not-told packages/web npx vitest run "$NAMED"
lab_step room-not-told the-room-not-told packages/web npx vitest run "$NAMED"
lab_step typed-words-left words-being-typed-not-told packages/web npx vitest run "$NAMED"
lab_step over-a-colleague-rule-out over-a-colleague-rule-taken-out packages/web npx vitest run "$OVER" src/lib/layout-live/__tests__/live-document.test.ts
lab_step every-edit-put-back-counts every-edit-put-back-counts packages/web npx vitest run "$OVER"
lab_note "the change as code"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
CHANGED=$(git diff --name-only 0ce5c2c921c8d9b8c66f0bfffdbd529efa0a6168 HEAD -- packages | grep -E "\.tsx?$" | tr '\n' ' ')
lab_step eslint-changed - . npx eslint $CHANGED
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step web-source-walking - packages/web npx vitest run $WALKERS
API_WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|walkSync|readFileSync\(" HEAD -- packages/api/src/__tests__ | grep -E "\.test\.ts$" | grep -v -- "-postgres\.test\.ts$" | sed 's|^HEAD:packages/api/||' | tr '\n' ' ')
lab_note "the API tests that read or walk its sources: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walking - packages/api npx vitest run $API_WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
