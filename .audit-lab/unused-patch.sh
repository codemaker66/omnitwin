#!/usr/bin/env bash
# An upgrade of drizzle-orm that leaves the patch naming the old version: the fault has changed the API's manifest
# to 0.45.4 and nothing else. The install must refuse, naming the unused patch; this exits 0 only then.
# The job's node_modules may be left part-changed: a chain runs this last.
set -u
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
grep -n '"drizzle-orm"' packages/api/package.json
out=$(pnpm install --no-frozen-lockfile --ignore-scripts 2>&1); rc=$?
printf '%s\n' "$out" | tail -n 25
if [ "$rc" -ne 0 ] && printf '%s\n' "$out" | grep -q -E 'UNUSED_PATCH|patches were not (applied|used)'; then
  echo "the install refused: the patch for drizzle-orm@0.45.2 was not used (exit $rc)"
  exit 0
fi
echo "Error: the install did not refuse the unused patch (exit $rc)"
exit 1
