#!/usr/bin/env bash
# Many more generated sessions than a suite could hold, on the planner that never discards work, joined with the
# piece identities and the two repairs to brought-back pieces: twenty thousand of two people on one layout, and six
# thousand of one person's two and three tabs. What still ends otherwise than its people left it is told by seed.
set -u
. .audit-lab/lib.sh
lab_step two-people-wide - packages/web env LAB_VARIANT=two-people-wide LAB_SESSIONS=10000 timeout 2300 npx vitest run src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step tabs-wide - packages/web env LAB_VARIANT=tabs-wide LAB_SESSIONS=3000 timeout 2300 npx vitest run src/lib/layout-live/__tests__/kept-copies-sessions.test.ts
