#!/usr/bin/env bash
# The comparison against the real thing: a batch at the edges of the rounding, with every dressing and note, stored
# through the API's signed-in and guest routes in PostgreSQL, each answer and read held against what was sent.
# Then the second half of the whole web suite.
set -u
. .audit-lab/lib.sh
lab_probe roundtrip-sent.test.ts packages/web/src/lib/__tests__/zz-lab-roundtrip-sent.test.ts
lab_step roundtrip-what-is-sent - packages/web npx vitest run --reporter=verbose src/lib/__tests__/zz-lab-roundtrip-sent.test.ts
lab_probe roundtrip-postgres.test.ts packages/api/src/__tests__/zz-lab-roundtrip-postgres.test.ts
lab_step roundtrip-stored-in-postgres - packages/api npx vitest run --reporter=verbose src/__tests__/zz-lab-roundtrip-postgres.test.ts
lab_probe roundtrip-compare.test.ts packages/web/src/lib/__tests__/zz-lab-roundtrip-compare.test.ts
lab_step roundtrip-compared - packages/web npx vitest run --reporter=verbose src/lib/__tests__/zz-lab-roundtrip-compare.test.ts
lab_note "the whole web suite, second half"
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
