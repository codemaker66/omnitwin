#!/usr/bin/env bash
# Bridge checks lab: API test files on the code before the change, the shared types too, which the API reads as built.
#   bash .checks-lab/old-types.sh <public commit> <report name> <old source paths> -- <file relative to packages/api>...
# Exit 1: every file ran, none was skipped and a case failed. Exit 0 otherwise. A step that calls it expects failure.
set -u
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "only on a hosted runner"; exit 0; fi
COMMIT="$1"; NAME="$2"; shift 2
OLD=""; while [ "$1" != "--" ]; do OLD="$OLD $1"; shift; done; shift
build() { (cd packages/types && node ./node_modules/typescript/bin/tsc --project tsconfig.build.json); }
git fetch --quiet --depth=1 origin "$COMMIT" && git checkout --quiet FETCH_HEAD -- $OLD || { echo "the old files could not be taken"; exit 0; }
s=0
if build; then
  (cd packages/api && node node_modules/vitest/vitest.mjs run "$@" --maxWorkers=1 --reporter=verbose --reporter=json --outputFile.json="$LAB_OUT/$NAME.json")
  node .checks-lab/report.mjs "$LAB_OUT/$NAME.json" "$#" fail && s=1
else echo "the old types did not build"; fi
git reset --quiet HEAD -- packages; git checkout --quiet -- packages; build || { echo "the types could not be built again"; exit 0; }
exit "$s"
