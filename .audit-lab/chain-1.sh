#!/usr/bin/env bash
# On a server that stores a piece under the identity it came with, as the API does. The same generated sessions of two people in one layout with the change's live client and with the identities' own
# before it. Each step prints one summary line for each kind of session. Then the named cases of news and waits.
set -u
. .audit-lab/lib.sh
BEFORE=3e025e667043a98a11f4c397ed3465420b0a3016
CLIENT=packages/web/src/lib/layout-live/live-client.ts
HERE=packages/web/src/lib/layout-live/__tests__
SESSIONS=src/lib/layout-live/__tests__/zz-lab-generated-sessions.test.ts
NAMED=src/lib/layout-live/__tests__/zz-lab-named-cases.test.ts
probes() {
  lab_probe shared-layout-harness.ts "$HERE/zz-lab-harness.ts"
  lab_probe generated-sessions.test.ts "$HERE/zz-lab-generated-sessions.test.ts"
  lab_probe named-cases.test.ts "$HERE/zz-lab-named-cases.test.ts"
}
probes
lab_step named-cases-on-the-change - packages/web env LAB_VARIANT=the-change npx vitest run --reporter=verbose "$NAMED"
probes
lab_step sessions-on-the-change - packages/web env LAB_VARIANT=the-change timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
probes
lab_old "$BEFORE" "$CLIENT"
lab_step sessions-before-the-change - packages/web env LAB_VARIANT=before-the-change timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
probes
lab_old "$BEFORE" "$CLIENT"
lab_step named-cases-before-the-change - packages/web env LAB_VARIANT=before-the-change npx vitest run --reporter=verbose "$NAMED"
