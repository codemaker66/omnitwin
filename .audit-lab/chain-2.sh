#!/usr/bin/env bash
# The counting test on the live client as the default branch has it (it must fail; the log shows what each case
# cost there), six planted faults on what a failed read and a dropped room owe, the web typecheck and eslint on the
# changed web files.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
COUNT=src/lib/layout-live/__tests__/live-client-requests.test.ts
lab_note "the live client as the default branch has it: the step must fail"
lab_old "$MASTER" packages/web/src/lib/layout-live/live-client.ts
lab_step requests-on-the-default-branch - packages/web npx vitest run --reporter=verbose "$COUNT"
lab_note "each fault must fail the case named for it"
lab_step fault-failed-read-gives-up a-failed-read-gives-up-what-was-announced packages/web npx vitest run --reporter=verbose "$COUNT" -t "though nobody saves again"
lab_step fault-no-wait-after-failure no-wait-after-a-failed-read packages/web npx vitest run --reporter=verbose "$COUNT" -t "dead for five minutes"
lab_step fault-wait-never-grows the-wait-never-grows packages/web npx vitest run --reporter=verbose "$COUNT" -t "dead for five minutes"
lab_step fault-refusal-tried-again a-refusal-tried-again-by-itself packages/web npx vitest run --reporter=verbose "$COUNT" -t "refused read"
lab_step fault-join-read-forgotten the-read-owed-on-joining-forgotten-while-busy packages/web npx vitest run --reporter=verbose "$COUNT" -t "came back during the hold"
lab_step fault-copy-cleared-on-drop the-copy-cleared-when-the-room-drops packages/web npx vitest run --reporter=verbose "$COUNT" -t "though the room dropped meanwhile"
lab_note "the change: every step exits 0"
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/lib/layout-live/live-client.ts "$COUNT"
