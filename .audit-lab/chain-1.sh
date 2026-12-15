#!/usr/bin/env bash
# Named cases the committed tests do not hold (a read that fails, a room that drops, long drags beside a busy
# colleague, a save that landed unheard), on the change, on the live client as the default branch has it, and with
# two small repairs; then the committed suites with each repair, and with two rules of the file taken out.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
CLIENT=packages/web/src/lib/layout-live/live-client.ts
HERE=packages/web/src/lib/layout-live/__tests__
NAMED=src/lib/layout-live/__tests__/zz-lab-named-cases.test.ts
COMMITTED="src/lib/layout-live/__tests__/live-client-requests.test.ts src/lib/layout-live/__tests__/live-client.test.ts src/lib/layout-live/__tests__/live-document.test.ts src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts"
probes() {
  lab_probe shared-layout-harness.ts "$HERE/zz-lab-harness.ts"
  lab_probe named-cases.test.ts "$HERE/zz-lab-named-cases.test.ts"
}
lab_note "the named cases, version by version"
probes
lab_step named-cases-on-the-change - packages/web env LAB_VARIANT=the-change npx vitest run --reporter=verbose "$NAMED"
probes
lab_old "$MASTER" "$CLIENT"
lab_step named-cases-on-the-default-branch - packages/web env LAB_VARIANT=the-default-branch npx vitest run --reporter=verbose "$NAMED"
probes
lab_step named-cases-with-the-repair repaired-failed-read-and-dropped-room packages/web env LAB_VARIANT=the-repair npx vitest run --reporter=verbose "$NAMED"
probes
lab_step named-cases-with-both-repairs repaired-and-outdated-copy-taken-first packages/web env LAB_VARIANT=both-repairs npx vitest run --reporter=verbose "$NAMED"
lab_note "the committed suites with each repair"
lab_step committed-with-the-repair repaired-failed-read-and-dropped-room packages/web npx vitest run --reporter=verbose $COMMITTED
lab_step committed-with-both-repairs repaired-and-outdated-copy-taken-first packages/web npx vitest run --reporter=verbose $COMMITTED
lab_note "two rules taken out: a committed suite that passes holds no case for the rule"
lab_step committed-dead-link-rule-removed failed-read-never-given-up packages/web npx vitest run --reporter=verbose $COMMITTED
lab_step committed-rejoin-rule-removed resync-forgotten-while-busy packages/web npx vitest run --reporter=verbose $COMMITTED
probes
lab_step named-rejoin-rule-removed resync-forgotten-while-busy packages/web env LAB_VARIANT=rejoin-rule-removed npx vitest run --reporter=verbose "$NAMED" -t "made while the room was down"
probes
lab_step named-dead-link-rule-removed failed-read-never-given-up packages/web env LAB_VARIANT=dead-link-rule-removed timeout 120 npx vitest run --reporter=verbose "$NAMED" -t "on a dead link"
