#!/usr/bin/env bash
# The generated replay over many more sequences than the suite runs, to meet rarer orders of events.
# The whole web suite ran on the code of this change before; only test files differ since.
set -u
. .audit-lab/lib.sh
lab_step many-more-sequences many-more-sequences packages/web npx vitest run src/stores/__tests__/editor-store-history-replay.test.ts
