#!/usr/bin/env bash
# The six sessions on the piece identities alone that end with a person's own table gone, replayed one after another
# with everything said that happens inside them: every act, every request, every copy taken in, every change a page
# made by itself, each reload and what it opened, and at the end every stored revision and every table the verdict
# was made from.
set -u
. .audit-lab/lib.sh
SEEDS=4540:own,6001:grid,8538:grid,3063:grid,5126:grid,7757:own
lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
lab_step six-gone-told - packages/web env LAB_VARIANT=six-gone-told LAB_SESSIONS=0 LAB_SEEDS="$SEEDS" timeout 1200 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
