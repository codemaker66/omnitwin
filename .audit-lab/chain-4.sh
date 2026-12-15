#!/usr/bin/env bash
# The same trial rule against the named cases and the store's own tests.
set -u
. .audit-lab/lib.sh
lab_step named-cases-with-the-trial-rule try-steps-sent-in-order-once-closed-named-cases packages/web npx vitest run src/stores/__tests__/editor-store-history-steps.test.ts src/stores/__tests__/editor-store-action-log.test.ts src/stores/__tests__/editor-store-history.test.ts src/stores/__tests__/editor-store-recorder-reset.test.ts src/stores/__tests__/editor-store-live.test.ts src/components/editor/__tests__/editor-bridge-leave.test.tsx src/__tests__/action-log-contract.test.tsx
