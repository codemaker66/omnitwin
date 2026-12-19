#!/usr/bin/env bash
# The checks around the change: the API's typecheck, eslint on the changed files, the API tests that walk the source,
# the target guards and the list of required suites, the tooling tests, the health and error units, the readiness
# suite on its own database, the push suite on its own (a delivered push whose record is refused, a refused claim),
# with its two rules taken out alone, and the package's own lint as CI runs it.
# Clean: every step exits 0, except the two push steps with a fault, which exit 1.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "every step exits 0 but the two with a fault (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/configuration-reviews.ts src/routes/enquiries.ts src/routes/events.ts src/routes/decisions.ts src/routes/venue-team.ts src/services/conversations.ts src/services/rota.ts src/services/conversation-commands.ts src/__tests__/conversation-commands-postgres.test.ts src/routes/turnaround-rules.ts src/db/one-after-another.ts "$AI" src/services/requests.ts src/services/decisions.ts src/routes/revenue-analytics.ts src/routes/reference-photos.ts src/routes/ai-assistant.ts src/routes/enquiry-summary-draft.ts src/routes/event-architect.ts src/routes/proposal-message-draft.ts src/routes/reconstruction-foundry.ts src/routes/foundry-derivative-rights.ts src/routes/runtime-package-previews.ts src/routes/assets.ts "$CATCHES" "$DECISIONS" src/__tests__/helpers/source-text.ts src/__tests__/middleware/require-editable-config.test.ts src/scripts/run-platform-postgres-tests.ts "$NOTICES" "$WALKER" src/db/connection-wait.ts src/db/client.ts src/index.ts src/lib/errors.ts src/middleware/error-normalizer.ts src/middleware/require-editable-config.ts src/middleware/connection-budget.ts src/scripts/check-required-postgres-suites.ts src/services/dietary-memory.ts src/services/email.ts src/services/push.ts src/services/push-triggers.ts src/services/ai-usage.ts src/routes/public-enquiries.ts src/routes/stripe-webhook.ts src/routes/contracts.ts src/routes/deposits.ts src/routes/proposals.ts src/routes/supplier-coordination.ts "$PG_SUITE" "$NEON_SUITE" "$MODEL" "$ROUTE" "$UNIT" "$DIETARY" "$PUSH" src/__tests__/helpers/connection-wait-cases.ts src/__tests__/helpers/connection-wait-model.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step postgres-target-guards-and-suite-list - packages/api npx vitest run --reporter=verbose src/__tests__/postgres-test-target-guards.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step tooling-tests - . bash -c 'node --test .github/scripts/*.test.mjs'
lab_step health-and-error-units - packages/api npx vitest run --reporter=verbose src/__tests__/health.test.ts src/__tests__/rate-limit-identity.test.ts src/__tests__/routes-inventory.test.ts src/__tests__/middleware/error-normalizer.test.ts src/__tests__/middleware/require-editable-config.test.ts src/__tests__/migration-readiness.test.ts src/__tests__/email.test.ts src/__tests__/push-routes.test.ts src/__tests__/ai-usage.test.ts
lab_step readiness-database - . bash .audit-lab/readiness-db.sh
lab_step readiness-suite - packages/api env VENVIEWER_READINESS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_readiness_test npx vitest run --reporter=verbose src/__tests__/health-readiness-postgres.test.ts
lab_step push-database - . bash .audit-lab/push-db.sh
lab_step push-suite - packages/api env VENVIEWER_PUSH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_push_test npx vitest run --reporter=verbose "$PUSH"
lab_note "each push rule taken out alone: exits 1"
lab_step push-suite-record-refusal-written-as-failed push-record-refusal-written-as-failed packages/api env VENVIEWER_PUSH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_push_test npx vitest run --reporter=verbose "$PUSH" -t "no database connection comes in time"
lab_step push-suite-claim-refusal-stops-the-loop push-claim-refusal-stops-the-loop packages/api env VENVIEWER_PUSH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_push_test npx vitest run --reporter=verbose "$PUSH" -t "no database connection comes in time"
lab_note "a move's notices while every connection is in use, on the job's migrated platform database: exits 0"
lab_step notices-suite - packages/api npx vitest run --reporter=verbose "$NOTICES"
lab_step notices-walker - packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step catches-walker - packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_note "each notice taken out of the person's request alone: exits 1"
lab_step notices-suite-review-notices-wait-with-the-request review-notices-wait-with-the-request packages/api npx vitest run --reporter=verbose "$NOTICES" -t "an approval"
lab_step notices-suite-enquiry-decision-email-waits-with-the-request enquiry-decision-email-waits-with-the-request packages/api npx vitest run --reporter=verbose "$NOTICES" -t "decision made while"
lab_step notices-suite-enquiry-notices-wait-with-the-request enquiry-notices-wait-with-the-request packages/api npx vitest run --reporter=verbose "$NOTICES" -t "enquiry stored while"
lab_step notices-suite-invitation-inviter-read-after-its-commit invitation-inviter-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "an invitation made while"
lab_step notices-suite-message-thread-read-after-its-commit message-thread-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a message sent while"
lab_step notices-suite-staff-member-read-after-its-commit staff-member-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a person added to the rota while"
lab_step notices-suite-shift-change-read-after-its-commit shift-change-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a rota shift changed while"
lab_step notices-suite-review-notice-failure-unlogged review-notice-failure-unlogged packages/api npx vitest run --reporter=verbose "$NOTICES" -t "whose notices find no connection"
lab_step ai-draft-refusal ai-draft-refusal-answered-as-a-failed-draft packages/api npx vitest run --reporter=verbose "$AI" -t "as the pool"
lab_step notices-suite-request-step-room-read-after-its-commit request-step-room-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a step on a request taken while"
lab_step notices-suite-event-graph-read-after-its-commit event-graph-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "an event made while"
lab_step notices-suite-revenue-bundle-read-after-its-commit revenue-bundle-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a revenue scenario made while"
lab_step notices-suite-photo-read-after-its-commit photo-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a reference photo added while"
lab_step notices-suite-photo-order-read-after-its-commit photo-order-read-after-its-commit packages/api npx vitest run --reporter=verbose "$NOTICES" -t "put in a new order while"
lab_step decisions-suite-decision-history-error-replaces-the-step-error decision-history-error-replaces-the-step-error packages/api npx vitest run --reporter=verbose "$DECISIONS" -t "when its history"
lab_step decisions-suite-decision-history-failure-unreported decision-history-failure-unreported packages/api npx vitest run --reporter=verbose "$DECISIONS" -t "history cannot be written either"
lab_step decisions-suite-decision-history-refusal-reported decision-history-refusal-reported packages/api npx vitest run --reporter=verbose "$DECISIONS" -t "history finds no connection either"
lab_step notices-walker-submit-notice-read-in-front submit-notice-read-in-front packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-reject-notice-read-in-front reject-notice-read-in-front packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-request-changes-notice-read-in-front request-changes-notice-read-in-front packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-enquiry-decision-venue-read-in-front enquiry-decision-venue-read-in-front packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step catches-walker-ai-draft-refusal-answered-as-a-failed-draft ai-draft-refusal-answered-as-a-failed-draft packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step catches-walker-foundry-mapper-refusal-answered-500 foundry-mapper-refusal-answered-500 packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step catches-walker-preview-refusal-answered-502 preview-refusal-answered-502 packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step catches-walker-catch-names-the-refusal-but-answers-500 catch-names-the-refusal-but-answers-500 packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step catches-walker-catch-answers-5xx-unnamed-then-throws catch-answers-5xx-unnamed-then-throws packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step catches-walker-lock-status-refusal-answered-as-lock-unavailable lock-status-refusal-answered-as-lock-unavailable packages/api npx vitest run --reporter=verbose "$CATCHES"
lab_step lock-status-unit-lock-status-refusal-answered-as-lock-unavailable lock-status-refusal-answered-as-lock-unavailable packages/api npx vitest run --reporter=verbose src/__tests__/middleware/require-editable-config.test.ts -t "passes a refused connection on"
lab_step notices-walker-event-change-note-waits-with-the-request event-change-note-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-enquiry-notices-wait-with-the-request enquiry-notices-wait-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-stripe-notice-waits-with-the-request stripe-notice-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-deposit-notice-waits-with-the-request deposit-notice-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-contract-notice-waits-with-the-request contract-notice-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-deal-move-waits-with-the-request deal-move-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-proposal-announcement-waits-with-the-request proposal-announcement-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-supplier-notice-waits-with-the-request supplier-notice-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_step notices-walker-ai-usage-record-waits-with-the-request ai-usage-record-waits-with-the-request packages/api npx vitest run --reporter=verbose "$WALKER"
lab_note "the routes as the pull request's first head had them: exit 1"
lab_old "$FIRST_HEAD" $FIRST_HEAD_ROUTES
lab_step notices-suite-on-the-first-head - packages/api npx vitest run --reporter=verbose "$NOTICES"
lab_old "$FIRST_HEAD" $FIRST_HEAD_ROUTES
lab_step notices-walker-on-the-first-head - packages/api npx vitest run --reporter=verbose "$WALKER"
lab_note "socket commands on their own database: the suite exits 0; its ledger rule taken out, and the code before it, exit 1"
lab_step commands-database - . bash .audit-lab/commands-db.sh
lab_step commands-suite - packages/api env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run --reporter=verbose src/__tests__/conversation-commands-postgres.test.ts
lab_step commands-suite-command-record-failure-loses-the-announcement command-record-failure-loses-the-announcement packages/api env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run --reporter=verbose src/__tests__/conversation-commands-postgres.test.ts -t "when its ledger row finds no connection"
# The reviewed head (3f6f3b1c1) is a local commit no runner can fetch: its conversation-commands.ts is carried in .audit-lab/old.
lab_step commands-case-on-the-reviewed-head - . bash .audit-lab/with-old-file.sh .audit-lab/old/conversation-commands.at-3f6f3b1c1.ts packages/api/src/services/conversation-commands.ts 600 bash -c 'cd packages/api && env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run --reporter=verbose src/__tests__/conversation-commands-postgres.test.ts -t "when its ledger row finds no connection"'
lab_note "this push's new cases on the pushed head's code: exit 1"
lab_old "$PUSHED_HEAD" $PUSHED_HEAD_FILES
lab_step notices-new-cases-on-the-pushed-head - packages/api npx vitest run --reporter=verbose "$NOTICES" -t "a message sent while|a person added to the rota while|a rota shift changed while"
lab_old "$PUSHED_HEAD" $PUSHED_HEAD_FILES
lab_step unit-new-cases-on-the-pushed-head - packages/api npx vitest run --reporter=verbose src/__tests__/db-connection-wait.test.ts -t "work that starts while it waits|handed on just before it closes"
lab_note "the platform suites as CI's platform gate runs them, the new one among them: exits 0"
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
