#!/usr/bin/env bash
# Each rule taken out alone: the cases that hold it must fail. Then the change as code: both typechecks, eslint on
# what changed, the web tests that walk the source tree, and the tooling tests.
set -u
. .audit-lab/lib.sh
NAMED=src/lib/layout-live/__tests__/live-unheard-save.test.ts
SESSIONS=src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts
RULES=src/lib/__tests__/unheard-save.test.ts
lab_note "each rule taken out alone: every step below must fail"
lab_step nothing-remembered every-unanswered-save-forgotten packages/web npx vitest run "$NAMED"
lab_step nothing-remembered-generated every-unanswered-save-forgotten packages/web npx vitest run "$SESSIONS"
lab_step a-refusal-remembered a-refusal-taken-for-a-save-that-may-have-landed packages/web npx vitest run "$RULES"
lab_step sent-twice-forgotten a-save-sent-twice-forgotten packages/web npx vitest run "$NAMED" "$RULES"
lab_step live-read-unlooked the-live-read-takes-a-copy-in-unlooked packages/web npx vitest run "$NAMED"
lab_step conflict-read-unlooked the-conflict-read-takes-the-own-copy-as-another-version packages/web npx vitest run "$NAMED"
lab_step local-id-left-in-undo a-found-piece-keeps-its-local-id-in-undo packages/web npx vitest run "$NAMED"
lab_step a-change-since-lost a-change-made-since-replaced-by-the-stored-row packages/web npx vitest run "$NAMED" "$RULES"
lab_step a-removal-since-kept-from-the-server a-piece-taken-away-since-confirmed-as-never-stored packages/web npx vitest run "$NAMED" "$RULES"
lab_step the-rest-of-the-save-dropped one-found-piece-drops-the-rest-of-the-save packages/web npx vitest run "$NAMED"
lab_step the-rest-of-the-save-dropped-generated one-found-piece-drops-the-rest-of-the-save packages/web npx vitest run "$SESSIONS" -t "one-grid"
lab_step the-whole-save-confirmed one-found-piece-confirms-the-whole-save packages/web npx vitest run "$NAMED"
lab_step only-further-on found-piece-by-piece-only-further-on packages/web npx vitest run "$NAMED"
lab_step only-the-latest-state a-piece-paired-only-by-its-latest-state packages/web npx vitest run "$NAMED" "$RULES"
lab_step no-look-by-kind-and-place no-second-look-by-kind-and-place packages/web npx vitest run "$NAMED" "$RULES"
lab_step no-look-by-kind-and-place-generated no-second-look-by-kind-and-place packages/web npx vitest run "$SESSIONS" -t "one-grid"
lab_step one-note-lost one-of-two-notes-lost packages/web npx vitest run "$NAMED" "$RULES"
lab_step the-stored-cloth-lost the-stored-cloth-lost packages/web npx vitest run "$NAMED" "$RULES"
lab_step identical-pieces-share-a-row two-identical-pieces-paired-with-one-row packages/web npx vitest run "$NAMED" "$RULES"
lab_note "the change as code"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step eslint-changed - . npx eslint packages/web/src/lib/unheard-save.ts packages/web/src/lib/saved-layout-content.ts packages/web/src/stores/editor-store.ts packages/web/src/lib/__tests__/unheard-save.test.ts packages/web/src/lib/layout-live/__tests__/stand-in-layout.ts packages/web/src/lib/layout-live/__tests__/live-unheard-save.test.ts packages/web/src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step source-walking - packages/web npx vitest run $WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
