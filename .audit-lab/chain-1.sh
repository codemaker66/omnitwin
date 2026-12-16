#!/usr/bin/env bash
# One planted fault of the change history's sender whose step had run no case: the wait before a request is given up,
# as it was before. The same case passes without it and must fail with it.
set -u
. .audit-lab/lib.sh
SENDING=src/stores/__tests__/action-log-sync-sending.test.ts
lab_step the-wait-for-each-size - packages/web npx vitest run "$SENDING" -t "gives .* bytes .* ms"
lab_step fault-wait-of-yesterday wait-of-yesterday packages/web npx vitest run "$SENDING" -t "gives 2000 bytes 26000 ms"
