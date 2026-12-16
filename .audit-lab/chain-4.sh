#!/usr/bin/env bash
# The new cases on the default branch's code: its manifests (no drizzle patch) installed, then the pg suite, the Neon
# suite and the model, each of which must fail. Around that, the ordinary road timed on this runner: with the patch,
# without it, and with it again (notes/ordinary-road.jsonl).
# Clean: the three ordinary-road steps, drizzle-without-the-patch and drizzle-with-the-patch-again exit 0; the
# three suites on the default branch's code exit 1, on the lines named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_probe zz-lab-ordinary-road.test.ts packages/api/src/__tests__/zz-lab-ordinary-road.test.ts
lab_step ordinary-road-with-the-patch - packages/api env LAB_NOTES=with-the-patch npx vitest run src/__tests__/zz-lab-ordinary-road.test.ts
lab_note "the default branch's manifests installed: the next three steps must exit 1"
lab_old "$BEFORE" package.json pnpm-lock.yaml
lab_step pg-suite-on-the-code-before - . bash .audit-lab/reinstall.sh packages/api npx vitest run --reporter=verbose "$PG_SUITE"
lab_step neon-suite-on-the-code-before - packages/api npx vitest run --reporter=verbose "$NEON_SUITE"
lab_step model-on-the-code-before - packages/api npx vitest run --reporter=verbose "$MODEL"
lab_step drizzle-without-the-patch - . bash -c '! bash .audit-lab/drizzle-files.sh check'
lab_probe zz-lab-ordinary-road.test.ts packages/api/src/__tests__/zz-lab-ordinary-road.test.ts
lab_step ordinary-road-without-the-patch - packages/api env LAB_NOTES=without-the-patch npx vitest run src/__tests__/zz-lab-ordinary-road.test.ts
lab_note "the branch's manifests installed again"
lab_step drizzle-with-the-patch-again - . bash .audit-lab/reinstall.sh . bash .audit-lab/drizzle-files.sh check
lab_probe zz-lab-ordinary-road.test.ts packages/api/src/__tests__/zz-lab-ordinary-road.test.ts
lab_step ordinary-road-with-the-patch-again - packages/api env LAB_NOTES=with-the-patch-again npx vitest run src/__tests__/zz-lab-ordinary-road.test.ts
