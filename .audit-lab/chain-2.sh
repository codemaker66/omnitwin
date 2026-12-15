#!/usr/bin/env bash
# The counting test on the code as the default branch has it (it must fail, and the log shows what each case
# cost there), two more planted faults, the web typecheck and eslint on the changed web files.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
lab_note "the live client as the default branch has it: the step must fail"
lab_old "$MASTER" packages/web/src/lib/layout-live/live-client.ts
lab_step requests-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$COUNT"
lab_note "each fault must fail the case named for it"
lab_step fault-read-during-a-drag a-read-sent-during-a-drag packages/web npx vitest run --reporter=verbose "$COUNT" -t "cancelled with nothing moved"
lab_step fault-sweep-not-asking the-sweep-not-asking packages/web npx vitest run --reporter=verbose "$COUNT" -t "key press that changes nothing"
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/lib/layout-live/live-client.ts "$COUNT"
