#!/usr/bin/env bash
# The first request after a pause, today's code and "keys kept" side by side, turn about, at the distances of ordinary days.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed second_tree kept keys-kept.patch || { tail -30 "$LAB"/logs/install-kept.log "$LAB"/logs/types-kept.log; exit 1; }
timed db_up || exit 1
timed small || exit 1
createdb -T tenx_small tenx_signin && psql -q -X -d tenx_signin -v ON_ERROR_STOP=1 -f "$LAB/people.sql" || exit 1
timed node "$LAB/measure.mjs" --now="$GITHUB_WORKSPACE" --kept="$TREES/kept" --db=tenx_signin --rounds="${ROUNDS:-4}" --goes="${GOES:-3}" --real=yes --until=12 || { tail -20 "$LAB"/logs/stack-36*.log; exit 1; }
# Do the project's own tests of the sign-in check, and its types, still stand with the change?
cd "$TREES/kept/packages/api"
timed pnpm exec vitest run src/__tests__/clerk-token-email-gate.test.ts src/__tests__/middleware/clerk-email.test.ts src/__tests__/auth-session-token.test.ts > "$LAB/logs/tests.log" 2>&1; grep -E "Test Files|Tests|status|FAIL" "$LAB/logs/tests.log" | head -20
timed node --max-old-space-size=8192 node_modules/typescript/bin/tsc --noEmit > "$LAB/logs/types-check.log" 2>&1; tail -5 "$LAB/logs/types-check.log"
true
