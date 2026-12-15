#!/usr/bin/env bash
# The same generated sessions of two people in one layout on the change and on the default branch's live client.
# Each step prints one summary line per kind of session.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
CLIENT=packages/web/src/lib/layout-live/live-client.ts
HERE=packages/web/src/lib/layout-live/__tests__
SESSIONS=src/lib/layout-live/__tests__/zz-lab-generated-sessions.test.ts
probes() {
  lab_probe shared-layout-harness.ts "$HERE/zz-lab-harness.ts"
  lab_probe generated-sessions.test.ts "$HERE/zz-lab-generated-sessions.test.ts"
}
probes
lab_step sessions-on-the-change - packages/web env LAB_VARIANT=the-change timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
probes
lab_old "$MASTER" "$CLIENT"
lab_step sessions-on-the-default-branch - packages/web env LAB_VARIANT=the-default-branch timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
