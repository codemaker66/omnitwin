#!/usr/bin/env bash
# Runs vitest with this lane's carried copies of the planner's store and its rules of unheard saves as they stood
# before the removal rule (a local head no runner can fetch), then puts the head's own files back. From packages/web:
#   [LAB_TIMEOUT=seconds] bash ../../.audit-lab/with-old.sh <vitest arguments>
set -u
OLD=../../.audit-lab/before-removal-rule
FILES="src/stores/editor-store.ts src/lib/unheard-save.ts"
for f in $FILES; do
  cp "$OLD/$(basename "$f")" "$f" || { echo "with-old: could not carry $f"; git checkout -- $FILES; exit 3; }
done
echo "with-old: $FILES as before the removal rule"
rc=0
timeout "${LAB_TIMEOUT:-800}" npx vitest run --reporter=verbose "$@" || rc=$?
git checkout -- $FILES
exit "$rc"
