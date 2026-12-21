#!/usr/bin/env bash
# The Pipeline desk's loading deal and the notices' people, chain 2: the second half of the whole web suite as CI's web
# job runs it, then the touched files twice more, the last time in another order. Every step exits 0.
set -u
. .audit-lab/lib.sh
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
REV=src/components/dashboard/__tests__/ReviewsView.test.tsx
ADMIN=src/components/dashboard/__tests__/AdminPanel.test.tsx
ONB=src/components/dashboard/__tests__/OnboardingView.test.tsx
REPLY=src/components/dashboard/__tests__/EnquiriesReplyAlarm.test.tsx
UPLOAD=src/components/shared/__tests__/ActivityFlows.test.tsx
BOX=src/components/shared/__tests__/ToastContainer.test.tsx
TOASTS=src/stores/__tests__/toast-store.test.ts
SIGNOUT=src/stores/__tests__/auth-store-notices.test.ts
DASH=src/__tests__/dashboard.test.ts

lab_note "the change: every step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
lab_step touched-files-run-3 - packages/web npx vitest run --reporter=verbose "$PIPE" "$REV" "$ADMIN" "$ONB" "$REPLY" "$UPLOAD" "$BOX" "$TOASTS" "$SIGNOUT" "$DASH"
lab_step touched-files-run-4-shuffled - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=968 "$DASH" "$SIGNOUT" "$TOASTS" "$BOX" "$UPLOAD" "$REPLY" "$ONB" "$ADMIN" "$REV" "$PIPE"
