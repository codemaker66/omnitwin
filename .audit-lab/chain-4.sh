#!/usr/bin/env bash
# Each rule taken out alone: the cases that hold it must fail. Then the change as code: the web typecheck, eslint
# on what changed, the web tests that walk the source tree, and the tooling tests.
set -u
. .audit-lab/lib.sh
NAMED=src/lib/layout-live/__tests__/live-refused-save.test.ts
RULES=src/lib/layout-live/__tests__/refused-save.test.ts
STORE_CASES=src/stores/__tests__/editor-store-live.test.ts
lab_note "each rule taken out alone: every step below must fail"
lab_step asked-while-a-press-holds a-press-held-asks-the-question packages/web npx vitest run "$NAMED"
lab_step asked-at-the-second-refusal one-retry-then-the-question packages/web npx vitest run "$NAMED"
lab_step asked-when-the-read-fails a-failed-read-asks-the-question packages/web npx vitest run "$NAMED" "$STORE_CASES"
lab_step no-wait-between-runs tries-again-without-waiting packages/web npx vitest run "$NAMED" "$RULES"
lab_step ticks-sent-during-a-wait autosave-ticks-sent-while-a-wait-runs packages/web npx vitest run "$NAMED"
lab_step waits-alike two-planners-wait-alike packages/web npx vitest run "$RULES"
lab_step another-opening-held-back a-wait-holds-back-another-opening packages/web npx vitest run "$NAMED" "$RULES"
lab_step waits-kept-after-landing waits-kept-after-a-save-lands packages/web npx vitest run "$STORE_CASES"
lab_step waiting-work-said-saved waiting-work-said-to-be-saved packages/web npx vitest run "$NAMED"
lab_step merged-outside-the-room the-question-gone-outside-the-room packages/web npx vitest run "$NAMED" "$STORE_CASES"
lab_step newer-copy-not-taken-in the-newer-copy-never-taken-in packages/web npx vitest run "$NAMED"
lab_note "the change as code"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step eslint-changed - . npx eslint packages/web/src/lib/layout-live/refused-save.ts packages/web/src/stores/editor-store.ts packages/web/src/components/editor/EditorBridge.tsx packages/web/src/lib/layout-live/__tests__/refused-save.test.ts packages/web/src/lib/layout-live/__tests__/watched-link.ts packages/web/src/lib/layout-live/__tests__/live-refused-save.test.ts packages/web/src/lib/layout-live/__tests__/live-refused-save-sessions.test.ts packages/web/src/stores/__tests__/editor-store-live.test.ts
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step source-walking - packages/web npx vitest run $WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'
