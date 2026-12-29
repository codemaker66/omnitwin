#!/usr/bin/env bash
# The whole app with its made-up venue, held up for the walk, a second made-up venue beside it, and all of it taken down after.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || exit 4
bash .claude/skills/verify/whole-app.sh --hold > "$LAB_OUT/whole-app.txt" 2>&1 & app=$!
for _ in $(seq 1 120); do grep -q "The app is at" "$LAB_OUT/whole-app.txt" && break; kill -0 $app 2>/dev/null || break; sleep 5; done
grep -q "The app is at" "$LAB_OUT/whole-app.txt" || { tail -20 "$LAB_OUT/whole-app.txt"; exit 1; }
cp .checks-lab/desk-venue.mts packages/api/desk-venue.mts
(cd packages/api && node --import tsx desk-venue.mts "$LAB_OUT/venue.json") && cp .checks-lab/desk-walk.mjs packages/api/desk-walk.mjs && (cd packages/api && node desk-walk.mjs "$LAB_OUT/venue.json"); said=$?
rm -f packages/api/desk-venue.mts packages/api/desk-walk.mjs
kill -INT $app 2>/dev/null; sleep 3; kill $app 2>/dev/null
exit $said
