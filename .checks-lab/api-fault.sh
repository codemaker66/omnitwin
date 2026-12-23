#!/usr/bin/env bash
# Bridge checks lab: one fault of faults.json against the API's cases on the platform database (run from the root).
# The API reads the shared types as built, so the types are built with the fault in them, and built again after the
# source is put back. Exit 1: the fault was killed (every file ran and a case failed). Exit 0: it survived, or it could
# not be planted or built, which a step that expects failure reports as not right.
#   bash .checks-lab/api-fault.sh <fault name> <file>...
set -u
NAME="$1"; shift
build() { (cd packages/types && node ./node_modules/typescript/bin/tsc --project tsconfig.build.json); }
putback() { git checkout --quiet -- packages; build; }
node .checks-lab/plant.mjs "$NAME" || exit 0
if ! build; then putback; echo "$NAME unclear: the types did not build with it"; exit 0; fi
(cd packages/api && EXPECT=fail bash ../../.checks-lab/platform-db.sh "fault-$NAME" 1 0 "$@"); s=$?
putback
if [ -n "$(git status --porcelain -- packages)" ]; then echo "the checkout could not be put back"; exit 0; fi
if [ "$s" -ne 0 ]; then echo "$NAME killed"; else echo "$NAME SURVIVED or unclear"; fi
exit "$s"
