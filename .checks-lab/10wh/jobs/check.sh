#!/usr/bin/env bash
# The project's own checks on the finished change, joined with today's master, and the suites that read what it changes.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
timed suites_db || exit 1
timed suites src/__tests__/onboarding-postgres.test.ts src/__tests__/event-phase-moves-postgres.test.ts || failed=1
(cd "$GITHUB_WORKSPACE/packages/web" && timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run src/components/editor/cockpit/__tests__/ShareLensPanel.client-link.test.tsx) || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
