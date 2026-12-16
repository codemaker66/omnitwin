#!/usr/bin/env bash
# The sales desks' notices, chain 1: the notices' own cases, the sign-in cases, the desks that raise notices, and every
# store, shared, dashboard, sign-in and API client test beside them; each rule taken out alone; the new cases on the
# default branch's files; the web typecheck, its own lint command whole and the tests that walk its source.
set -u
. .audit-lab/lib.sh
BEFORE=0a2c1551d9a305495019755da2eb8ea5b59720a2
TOASTS=src/stores/__tests__/toast-store.test.ts
BOX=src/components/shared/__tests__/ToastContainer.test.tsx
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
ASYNC=src/components/dashboard/__tests__/DashboardAsyncAccessibility.test.tsx
WATCH=src/components/dashboard/pricing/__tests__/CompetitorWatch.test.tsx

lab_note "the change: every step exits 0"
lab_step notices-and-sign-in-cases - packages/web npx vitest run --reporter=verbose "$TOASTS" "$BOX" "$SIGNOUT"
lab_step desks-raising-notices - packages/web npx vitest run --reporter=verbose "$PIPE" "$REV" "$ASYNC" "$WATCH"
lab_step beside - packages/web npx vitest run src/stores src/components/shared src/components/dashboard src/components/auth src/api
lab_step cases-reversed - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=915 "$SIGNOUT" "$BOX" "$TOASTS" "$PIPE"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-notices-kept-after-sign-out notices-kept-after-sign-out packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "leaves no staying notice once the person signs out"
lab_step fault-dismiss-names-the-same dismiss-names-the-same-for-all packages/web npx vitest run --reporter=verbose "$BOX" -t "names which notice each Dismiss takes away"
lab_step fault-cleared-on-failed-check notices-cleared-on-any-empty-sign-in packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "keeps them through an access check that fails"
lab_step fault-dismiss-name-whole-notice dismiss-name-is-the-whole-notice packages/web npx vitest run --reporter=verbose "$BOX" -t "names a long notice's Dismiss in a few words"

lab_note "the default branch's files (${BEFORE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BEFORE" packages/web/src/stores/auth-store.ts packages/web/src/stores/toast-store.ts
lab_step before-sign-out - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "leaves no staying notice once the person signs out"
lab_old "$BEFORE" packages/web/src/components/shared/ToastContainer.tsx
lab_step before-dismiss-names - packages/web npx vitest run --reporter=verbose "$BOX" -t "names which notice each Dismiss takes away"
lab_old "$BEFORE" packages/web/src/stores/auth-store.ts packages/web/src/stores/toast-store.ts
lab_step before-failed-check-then-other-person - packages/web npx vitest run --reporter=verbose "$SIGNOUT" -t "leaves none when a different person is confirmed after a failed check"
