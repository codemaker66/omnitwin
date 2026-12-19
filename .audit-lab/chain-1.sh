#!/usr/bin/env bash
# The last two repairs alone: the lint, the unit suite and its two closing-pool cases on the pushed head's code, each
# alone and in either order, and the socket command suite.
# Clean: every step exits 0, except the steps with a fault, the four on the pushed head's code and the one on the
# reviewed head's, which each exit 1; on the pushed head's code both cases fail in both orders ("2 failed").
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
LATER="work that starts while it waits"
EMAIL="handed on just before it closes"
COMMANDS=src/__tests__/conversation-commands-postgres.test.ts
COMMANDS_DB=VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test
lab_note "the change: every step exits 0"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
lab_step unit - packages/api npx vitest run --reporter=verbose "$UNIT"
lab_step close-cases-reversed - packages/api bash ../../.audit-lab/close-cases-reversed.sh
lab_step commands-database - . bash .audit-lab/commands-db.sh
lab_step commands-suite - packages/api env "$COMMANDS_DB" npx vitest run --reporter=verbose "$COMMANDS"
lab_note "each rule taken out alone: exits 1"
lab_step unit-close-waits-on-a-snapshot close-waits-on-a-snapshot packages/api npx vitest run --reporter=verbose "$UNIT" -t "$LATER"
lab_step unit-email-registers-late email-registers-late packages/api npx vitest run --reporter=verbose "$UNIT" -t "$EMAIL"
lab_step unit-email-waits-with-the-request email-waits-with-the-request packages/api npx vitest run --reporter=verbose "$UNIT" -t "an e-mail sent from a request"
lab_step commands-record-failure command-record-failure-loses-the-announcement packages/api env "$COMMANDS_DB" npx vitest run --reporter=verbose "$COMMANDS" -t "when its ledger row finds no connection"
lab_note "the two closing-pool cases on the pushed head's code, alone and in either order: exit 1, both failing"
lab_old "$PUSHED_HEAD" packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts
lab_step later-work-alone-on-the-pushed-head - packages/api npx vitest run --reporter=verbose "$UNIT" -t "$LATER"
lab_old "$PUSHED_HEAD" packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts
lab_step email-alone-on-the-pushed-head - packages/api npx vitest run --reporter=verbose "$UNIT" -t "$EMAIL"
lab_old "$PUSHED_HEAD" packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts
lab_step email-then-later-on-the-pushed-head - packages/api npx vitest run --reporter=verbose "$UNIT" -t "$LATER|$EMAIL"
lab_old "$PUSHED_HEAD" packages/api/src/db/connection-wait.ts packages/api/src/services/email.ts
lab_step later-then-email-on-the-pushed-head - packages/api bash ../../.audit-lab/close-cases-reversed.sh
lab_note "the socket case on the reviewed head's command service (a local commit, carried in .audit-lab/old): exits 1"
lab_step commands-case-on-the-reviewed-head - . bash .audit-lab/with-old-file.sh .audit-lab/old/conversation-commands.at-3f6f3b1c1.ts packages/api/src/services/conversation-commands.ts 600 bash -c "cd packages/api && env $COMMANDS_DB npx vitest run --reporter=verbose $COMMANDS -t 'when its ledger row finds no connection'"
