#!/usr/bin/env bash
# A deal moved to another stage, chain 4: the second half of the whole web suite, as CI's web job runs it, and the web
# package's own lint command whole. Then the cases of the notice a refused move leaves when the person has gone, and of
# the bridge to an API from before, each rule taken out alone, failing the case named for it; the same cases on the
# default branch's desk and client files, each failing at its own expectation.
set -u
. .audit-lab/lib.sh
BASE=3216a3f3f2b994e74bbdbc2c1a51180c0a1547f7
PIPE=src/components/dashboard/__tests__/PipelineDesk.test.tsx
BRIDGE=src/api/__tests__/crm-move-as-seen.test.ts
D=packages/web/src/components/dashboard
CRM=packages/web/src/api/crm.ts
AWAY_STEP="says a step on refused after the person moved to another deal"
AWAY_CLOSING="says closing a deal refused after the person moved to another deal"
OLDER_API="moves the deal when an API from before refuses what a move says it saw"
SENT_TWICE="is sent with what was seen of the step and its date, and once more without it"
SENT_ONCE="is not sent again for any other refusal"

lab_note "the change: every step exits 0"
lab_step web-suite-second-half - . pnpm --filter @omnitwin/web run test --shard=2/2
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step bridge-cases-four-times - packages/web bash -c 'for n in 1 2 3 4; do npx vitest run --reporter=verbose "$0" || exit 1; done' "$BRIDGE"

lab_note "each rule taken out alone: each step must fail, at the case named"
lab_step fault-refused-move-said-on-the-deal-now-open refused-move-said-on-the-deal-now-open packages/web npx vitest run --reporter=verbose "$PIPE" -t "$AWAY_STEP"
lab_step fault-refused-closing-said-on-the-deal-now-open refused-move-said-on-the-deal-now-open packages/web npx vitest run --reporter=verbose "$PIPE" -t "$AWAY_CLOSING"
lab_step fault-refused-move-notice-not-stamped refused-move-notice-not-stamped packages/web npx vitest run --reporter=verbose "$PIPE" -t "$AWAY_STEP"
lab_step fault-older-api-refusal-not-bridged older-api-refusal-not-bridged packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "$SENT_TWICE"
lab_step fault-older-api-refusal-not-bridged-on-the-desk older-api-refusal-not-bridged packages/web npx vitest run --reporter=verbose "$PIPE" -t "$OLDER_API"
lab_step fault-any-validation-refusal-bridged any-validation-refusal-bridged packages/web npx vitest run --reporter=verbose "$BRIDGE" -t "$SENT_ONCE"

lab_note "the default branch's desk and client files (${BASE:0:9}) with the new cases: each must fail, at the case's own expectation"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-step-refused-after-the-person-went - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$AWAY_STEP"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-closing-refused-after-the-person-went - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$AWAY_CLOSING"
lab_old "$BASE" "$D/PipelineDesk.tsx" "$D/changed-elsewhere.ts" "$CRM"
lab_step before-older-api-on-the-desk - packages/web npx vitest run --reporter=verbose "$PIPE" -t "$OLDER_API"
lab_old "$BASE" "$CRM"
lab_step before-bridge-cases - packages/web npx vitest run --reporter=verbose "$BRIDGE"
