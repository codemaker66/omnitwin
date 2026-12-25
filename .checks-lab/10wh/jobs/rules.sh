#!/usr/bin/env bash
# The tests of this change, and then each of its rules taken out in turn: a test has to notice every time.
source "$(dirname "$0")/../lab.sh"
timed suites_db || exit 1
failed=0
MINE="src/__tests__/middleware/clerk-keys.test.ts src/__tests__/middleware/clerk-email.test.ts src/__tests__/middleware/clerk-email-team.test.ts src/__tests__/middleware/sign-in-ready.test.ts src/__tests__/sign-in-unavailable.test.ts src/__tests__/sign-in-ready-postgres.test.ts src/__tests__/clerk-token-email-gate.test.ts src/__tests__/auth-session-token.test.ts src/__tests__/auth-user-resolution-failure.test.ts src/__tests__/layout-socket.test.ts src/__tests__/webhooks.test.ts"
for f in $MINE; do [ -f "$GITHUB_WORKSPACE/packages/api/$f" ] || MINE="${MINE/$f/}"; done
# shellcheck disable=SC2086
timed suites $MINE || failed=1
# The web's own tests around the card, here because the other job has no time left for them.
(cd "$GITHUB_WORKSPACE/packages/web" && timed pnpm exec vitest related --run --reporter=dot src/components/auth/ClerkAuthBridge.tsx > "$LAB/logs/web-related.log" 2>&1; c=$?; grep -E "Test Files|  Tests |FAIL" "$LAB/logs/web-related.log"; exit $c) || failed=1
(cd "$GITHUB_WORKSPACE/packages/api" && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD node "$LAB/rules.mjs") || failed=1
exit $failed
