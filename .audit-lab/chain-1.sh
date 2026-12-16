#!/usr/bin/env bash
# The change history's sender after its last review: its suites, the store's, the hook's and the contract's, the
# sign-in bridge's, the typecheck and the web package's own lint; the new cases on the branch before them; and a planted
# fault for each rule about who sends and what waits for what.
set -u
. .audit-lab/lib.sh
BEFORE=f536b557c4c5829bf85f8762cbcce94ee186cddf
W=packages/web/src
SENDING=src/stores/__tests__/action-log-sync-sending.test.ts
REOPENED=src/stores/__tests__/action-log-sync-reopened.test.ts
BRIDGE=src/components/auth/__tests__/SignedInRequestsAfterLeave.test.tsx
OLD="$W/stores/action-log-sync.ts $W/api/auth-bridge.ts $W/components/auth/ClerkAuthBridge.tsx"
lab_note "the change: every step exits 0"
lab_step sending - packages/web npx vitest run "$SENDING"
lab_step reopened - packages/web npx vitest run "$REOPENED"
lab_step sender-and-store - packages/web npx vitest run src/stores/__tests__/action-log-sync-server.test.ts src/stores/__tests__/action-log-sync.test.ts src/stores/__tests__/action-log-store.test.ts src/stores/__tests__/editor-store-action-log.test.ts
lab_step hook-and-contract - packages/web npx vitest run src/hooks/__tests__/use-change-history.test.tsx src/__tests__/action-log-contract.test.tsx src/api/__tests__/action-log-api.test.ts
lab_step sign-in-suites - packages/web npx vitest run src/components/auth src/__tests__/PlannerAuthBoundary.test.tsx src/__tests__/EditorPage.sign-in-claim.test.tsx src/__tests__/api-client.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_note "the branch before its last review: each step must fail"
lab_old "$BEFORE" $OLD
lab_step before-switch-in-the-sender - packages/web npx vitest run "$SENDING" -t "drops what was kept with nobody signed in"
lab_old "$BEFORE" $OLD
lab_step before-switch-through-the-bridge - packages/web npx vitest run "$BRIDGE" -t "in the moment before the page has noticed the switch either"
lab_note "each fault must fail the case named for it"
lab_step identity-not-compared identity-not-compared packages/web npx vitest run "$SENDING" -t "while that sign-in is being checked|someone else.s sign-in is being checked"
lab_step kept-copy-crosses-people kept-copy-crosses-people packages/web npx vitest run "$SENDING" -t "drops what was kept for the person before"
lab_step absorbed-save-crosses-people absorbed-save-crosses-people packages/web npx vitest run "$SENDING" -t "gives an absorbed save no attempt once someone else has signed in"
lab_step nobody-signed-in-sends-nothing nobody-signed-in-sends-nothing packages/web npx vitest run "$SENDING" -t "still makes the attempt with nobody signed in"
lab_step the-bearer-not-asked the-bearer-not-asked packages/web npx vitest run "$SENDING" -t "before the page has noticed"
lab_step the-bearer-not-asked-through-the-bridge the-bearer-not-asked packages/web npx vitest run "$BRIDGE"
lab_step the-bridge-does-not-say-whose-token the-bridge-does-not-say-whose-token packages/web npx vitest run "$BRIDGE"
lab_step a-kept-copy-crosses-a-sign-in a-kept-copy-crosses-a-sign-in packages/web npx vitest run "$SENDING" -t "drops what was kept with nobody signed in"
lab_step waits-for-the-first-earlier-only waits-for-the-first-earlier-only packages/web npx vitest run "$REOPENED"
lab_step waits-for-the-last-earlier-only waits-for-the-last-earlier-only packages/web npx vitest run "$REOPENED"
lab_step follow-up-of-two-logs-counts-as-one follow-up-of-two-logs-counts-as-one packages/web npx vitest run "$REOPENED"
lab_step follow-up-of-two-logs-counts-as-the-last follow-up-of-two-logs-counts-as-the-last packages/web npx vitest run --reporter=verbose "$REOPENED"
lab_step follow-up-sends-what-the-cursor-passed follow-up-sends-what-the-cursor-passed packages/web npx vitest run "$SENDING" -t "leaves out of that attempt"
