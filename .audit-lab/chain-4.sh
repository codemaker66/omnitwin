#!/usr/bin/env bash
# The web package whole where this change meets it: its typecheck, eslint on every web file the change touches (four
# at a time), the web tests that walk the source tree, the repository's tooling tests, the editor store's suites, the
# start-up requests and the guest claim, and the named cases of piece identities beside the device copy. Every step
# exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
WEB_CHANGED="src/lib/anonymous-planner-draft.ts src/lib/kept-copies.ts src/lib/planner-draft-storage.ts src/stores/editor-store.ts
 src/lib/editor-save-status.ts src/components/planner-chrome/Slate.tsx src/lib/planner-held-leaving.ts src/hooks/use-held-leaving.ts
 src/pages/EditorPage.tsx src/components/editor/PlannerLeavingNotes.tsx
 src/lib/__tests__/anonymous-planner-draft.test.ts src/lib/__tests__/kept-copies.test.ts src/lib/__tests__/planner-draft-storage.test.ts
 src/stores/__tests__/editor-store-conflict-choice.test.ts src/stores/__tests__/editor-store-kept-copies.test.ts
 src/lib/layout-live/__tests__/kept-copies-sessions.test.ts src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
 src/lib/__tests__/slate-save-state.test.ts src/stores/__tests__/editor-store-leaving.test.ts
 src/components/planner-chrome/__tests__/slate-leaving.test.tsx src/components/editor/__tests__/PlannerLeavingNotes.test.tsx
 src/__tests__/EditorPage.address-hold.test.tsx"
lab_note "web files the change touches: $(echo $WEB_CHANGED | wc -w)"
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts
lab_step startup-requests-and-guest-claim - packages/web npx vitest run src/__tests__/EditorPage.startup-requests.test.tsx src/__tests__/EditorPage.sign-in-claim.test.tsx src/stores/__tests__/editor-store-startup-handoff.test.ts src/__tests__/public-claim-guard.test.ts src/api/__tests__/plan-claim-secret-header.test.ts
lab_step identity-named-cases - packages/web npx vitest run src/lib/layout-live/__tests__/piece-identity.test.ts src/lib/layout-live/__tests__/changed-over-colleague.test.ts src/lib/__tests__/unheard-save.test.ts
