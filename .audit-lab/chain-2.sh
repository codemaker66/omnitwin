#!/usr/bin/env bash
# The same generated sessions of two people in one layout on four versions of the live client: the change, the
# default branch's, and the change with each repair. Each step prints one summary line per kind of session.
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
probes
lab_step sessions-with-the-repair repaired-failed-read-and-dropped-room packages/web env LAB_VARIANT=the-repair timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
probes
lab_step sessions-with-both-repairs repaired-and-outdated-copy-taken-first packages/web env LAB_VARIANT=both-repairs timeout 900 npx vitest run --reporter=verbose "$SESSIONS"
lab_note "whether a HEAD request has an allowance beside its GET route's"
lab_probe head-allowance.test.ts packages/api/src/__tests__/zz-lab-head-allowance.test.ts
lab_step head-request-allowance - packages/api npx vitest run --reporter=verbose src/__tests__/zz-lab-head-allowance.test.ts
