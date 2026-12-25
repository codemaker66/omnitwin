#!/usr/bin/env bash
# The project's own checks on a finished change (hosted.sh ... --head=<branch>). Copy this into <your folder>/jobs/ and name your PostgreSQL suites below.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
# The PostgreSQL suites that touch the change, from packages/api. One that skips or does not run fails this job. Look for "SUITE" in the log.
SUITES="${SUITES:-}"
if [ -n "$SUITES" ]; then
  timed suites_db || exit 1
  # shellcheck disable=SC2086
  timed suites $SUITES || failed=1
fi
# These read the leaflet, its pictures or the cache rules from disk, so nothing they import has changed and check.sh does not pick them.
web_files() { (cd "$GITHUB_WORKSPACE/packages/web" && pnpm exec vitest run src/__tests__/trades-house-leaflet-pictures.test.ts src/__tests__/image-ladders.test.ts src/__tests__/TradesHouseLeafletArtifact.test.ts src/__tests__/trades-house-leaflet-frame.test.tsx src/__tests__/TradesHouseExperience.test.tsx src/__tests__/vercel-cache-headers.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/n1-grep-gates.test.ts src/features/trades-house/__tests__/quiz-image-sources.test.ts); }
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash -c "$(declare -f web_files); web_files" || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
