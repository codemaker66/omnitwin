#!/usr/bin/env bash
# A Diary write says what the person saw: chain 2, the API. The suites beside the booking cores on PostgreSQL and
# without it, the API tests that walk the source tree, the API typecheck, the API's own lint command whole, and
# each server rule taken out alone, which must fail the case named for it.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/booking-mutations-postgres.test.ts
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')

lab_note "the change: every step exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step beside-on-the-database - packages/api npx vitest run --reporter=verbose src/__tests__/diary-move-reaches-event-postgres.test.ts src/__tests__/hold-promotion-postgres.test.ts src/__tests__/decisions-postgres.test.ts src/__tests__/booking-event-bind-postgres.test.ts src/__tests__/floor-changes-postgres.test.ts src/__tests__/supplier-arrivals-postgres.test.ts src/__tests__/socket-identity-postgres.test.ts src/__tests__/enquiry-bookings-postgres.test.ts
lab_step beside-without-the-database - packages/api npx vitest run --reporter=verbose src/__tests__/bookings-routes.test.ts src/__tests__/bookings-idempotency.test.ts src/__tests__/services/diary-commands.test.ts src/__tests__/ws/diary-live.test.ts src/__tests__/state-machines/booking.test.ts src/__tests__/decisions.test.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint

lab_note "each fault must fail the case named for it"
lab_step fault-update-judges-nothing update-judges-nothing-it-was-told packages/api npx vitest run --reporter=verbose "$SUITE" -t "saved over a colleague"
lab_step fault-update-judges-nothing-sessions update-judges-nothing-it-was-told packages/api npx vitest run --reporter=verbose "$SUITE" -t "across generated sessions"
lab_step fault-step-judged-after-its-rules step-judged-only-after-its-own-rules packages/api npx vitest run --reporter=verbose "$SUITE" -t "release of a hold confirmed elsewhere"
lab_step fault-step-not-judged-under-lock step-not-judged-again-under-the-lock packages/api npx vitest run --reporter=verbose "$SUITE" -t "provisional again under the lock"
lab_step fault-step-not-judged-under-its-locks step-not-judged-again-under-the-lock packages/api npx vitest run --reporter=verbose "$SUITE" -t "again under its locks"
lab_step fault-waited-step-without-booking stale-step-told-without-the-booking packages/api npx vitest run --reporter=verbose "$SUITE" -t "another room while it waited"
lab_step fault-command-drops-the-booking command-refusal-drops-the-booking packages/api npx vitest run --reporter=verbose "$SUITE" -t "refuses a stale note alike"
lab_step fault-decision-date-on-a-confirmed a-decision-date-on-a-booking-not-a-hold packages/api npx vitest run --reporter=verbose "$SUITE" -t "refuses a decision date on a booking that is no longer a hold"
