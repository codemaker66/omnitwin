#!/usr/bin/env bash
# Runs vitest with the stand-in of the layout's room as it stood before it was given its seams (a held save and a held read),
# carried in this lane, then puts the head's own file back. From packages/web:
#   bash ../../.audit-lab/with-old-stand-in.sh <vitest arguments>
set -u
FILE="src/lib/layout-live/__tests__/stand-in-layout.ts"
OLD="../../.audit-lab/before-the-seams/stand-in-layout.ts"
[ -f "$OLD" ] || { echo "with-old-stand-in: the carried stand-in is missing"; exit 3; }
cp "$OLD" "$FILE" || { echo "with-old-stand-in: could not carry the stand-in"; git checkout -- "$FILE"; exit 3; }
echo "with-old-stand-in: the stand-in as it was before its seams"
rc=0
timeout "${LAB_TIMEOUT:-900}" npx vitest run --reporter=verbose "$@" || rc=$?
git checkout -- "$FILE"
exit "$rc"
