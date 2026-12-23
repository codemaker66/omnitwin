#!/usr/bin/env bash
# Builds the web app from the code before this change and from the change, in the same folder with the same installed
# packages, and compares the two sites file by file (compare-builds.mjs).
#   bash .checks-lab/two-builds.sh <full id of the default branch's commit the change stands on>
# The change is built twice, to show that the same code gives the same files, and each side once more with source maps,
# which name the source files that are in the site. The key is the made-up one the repository's own CI builds with.
set -uo pipefail
builds="$RUNNER_TEMP/two-builds"
build() { # <name> [flag for Vite]: leaves the site in packages/web/dist
  echo "== build: $1"
  ( cd packages/web && VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck NODE_OPTIONS=--max-old-space-size=8192 pnpm exec vite build ${2:+"$2"} ) \
    || { echo "the build \"$1\" failed"; return 1; }
}
keep() { mv packages/web/dist "$builds/$1"; }
if [ "$1" = older-side ]; then
  build before && keep before && build before-maps --sourcemap && keep before-maps
  exit $?
fi
status=0
mkdir -p "$builds"
build change || exit 1
echo "== the checks the repository's CI runs on a built site"
( cd packages/web && REQUIRE_WEB_DIST=1 node node_modules/vitest/vitest.mjs run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts ) \
  && echo "  the built site passes CI's own checks of it" >> "$LAB_OUT/results-4.txt" \
  || { echo "  CI's own checks of the built site FAILED" >> "$LAB_OUT/results-4.txt"; status=1; }
keep change && build change-again && keep change-again && build change-maps --sourcemap && keep change-maps || exit 1
bash .checks-lab/on-old-code.sh "$1" 'bash "$LAB_FILES/two-builds.sh" older-side' || exit 1
for side in before change; do tar -czf "$LAB_OUT/site-$side.tgz" -C "$builds/$side" index.html assets; done
node .checks-lab/compare-builds.mjs "$builds" "$LAB_OUT/results-4.txt" || status=1
exit "$status"
