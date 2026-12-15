#!/usr/bin/env bash
# The route: its PostgreSQL suite, its own suite and the parser's; the new cases on the route before; a planted fault
# for the allowance and for the refusal's words; the read page's plan measured with other layouts' rows on both sides;
# the typecheck and eslint on the files this change touches.
set -u
. .audit-lab/lib.sh
BEFORE=ec5614608e5e99ece8aacd47d55ee7a91a506412
PG=src/__tests__/action-log-postgres.test.ts
ROUTES=src/__tests__/action-log-routes.test.ts
lab_step action-log-postgres - packages/api npx vitest run "$PG"
lab_step routes-schema-and-limits - packages/api npx vitest run "$ROUTES" src/__tests__/action-log-schema.test.ts src/__tests__/rate-limit-identity.test.ts src/__tests__/not-found-requests.test.ts
lab_note "the new and changed cases on the route before: failures are expected here"
lab_old "$BEFORE" packages/api/src/routes/action-log.ts
lab_step routes-before - packages/api npx vitest run "$ROUTES"
lab_old "$BEFORE" packages/api/src/routes/action-log.ts
lab_step allowance-before - packages/api npx vitest run "$PG" -t "counts the history's writes apart"
lab_note "planted faults: each step must fail in the case it names"
lab_step fault-history-shares-the-saves-allowance history-shares-the-saves-allowance packages/api npx vitest run "$PG" -t "counts the history's writes apart"
lab_step fault-history-allowance-raised history-allowance-raised packages/api npx vitest run "$PG" -t "counts the history's writes apart"
lab_step fault-refusal-carries-every-branch refusal-carries-every-branch packages/api npx vitest run "$ROUTES" -t "names what it refuses by code, path and message only"
lab_note "the read page's plan, after ANALYZE, with a few thousand rows of other layouts before and after: the figures are in notes/read-plan.jsonl"
lab_step read-plan - packages/api bash -c 'node ../../.audit-lab/add-plan-case.mjs && npx vitest run src/__tests__/action-log-postgres.test.ts -t "whatever other layouts"'
API=$(grep -E "^packages/api/src/.*\.ts$" .audit-lab/changed-files.txt | sed 's|^packages/api/||' | tr '\n' ' ')
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint - packages/api node ./node_modules/eslint/bin/eslint.js $API
