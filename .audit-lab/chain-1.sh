#!/usr/bin/env bash
# Named cases on the change and on the live client as the default branch has it: news that comes while a read is
# out, the waits after reads that fail, and a table placed by someone alone whose save landed unheard.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
CLIENT=packages/web/src/lib/layout-live/live-client.ts
HERE=packages/web/src/lib/layout-live/__tests__
NAMED=src/lib/layout-live/__tests__/zz-lab-named-cases.test.ts
probes() {
  lab_probe shared-layout-harness.ts "$HERE/zz-lab-harness.ts"
  lab_probe named-cases.test.ts "$HERE/zz-lab-named-cases.test.ts"
}
probes
lab_step named-cases-on-the-change - packages/web env LAB_VARIANT=the-change npx vitest run --reporter=verbose "$NAMED"
probes
lab_old "$MASTER" "$CLIENT"
lab_step named-cases-on-the-default-branch - packages/web env LAB_VARIANT=the-default-branch npx vitest run --reporter=verbose "$NAMED"
