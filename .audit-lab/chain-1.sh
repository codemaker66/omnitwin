#!/usr/bin/env bash
# One planner's requests in a busy shared minute, by kind: on the change, and with the live client as the default
# branch has it. Clean: the change's step exits 0 (nobody is left on an older layout); the counts are in notes/.
set -u
. .audit-lab/lib.sh
RUN='node .audit-lab/make-probe.mjs && cd packages/web && npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-lab-shared-minute.test.ts -t "a busy shared minute"'
lab_step shared-minute-on-the-change - . env LAB_NOTES=on-the-change bash -c "$RUN"
lab_old 27c17a0b291e02cb71f9b199e312bbb680500f93 packages/web/src/lib/layout-live/live-client.ts
lab_step shared-minute-on-the-default-branch - . env LAB_NOTES=on-the-default-branch bash -c "$RUN"
