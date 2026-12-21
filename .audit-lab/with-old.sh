#!/usr/bin/env bash
# Runs vitest with this lane's carried copies of the planner's store, its history, its rules of unheard saves and the live
# room's client (which asks the store what an older one cannot say) as they stood at a local head no runner can fetch, then
# puts the head's own files back: before the removal rule, or, with LAB_OLD_DIR=before-the-mark, before put-backs were
# marked, or before-the-landing-rule, or before-this-round. A file a folder does not carry is the head's own. From packages/web:
#   [LAB_TIMEOUT=seconds] [LAB_OLD_DIR=name] bash ../../.audit-lab/with-old.sh <vitest arguments>
set -u
OLD_DIR="${LAB_OLD_DIR:-before-removal-rule}"
OLD="../../.audit-lab/$OLD_DIR"
FILES="src/stores/editor-store.ts src/lib/unheard-save.ts src/lib/layout-live/live-client.ts src/lib/editor-history.ts"
carried=""
for f in $FILES; do
  [ -f "$OLD/$(basename "$f")" ] || continue
  cp "$OLD/$(basename "$f")" "$f" || { echo "with-old: could not carry $f"; git checkout -- $FILES; exit 3; }
  carried="$carried $f"
done
[ -n "$carried" ] || { echo "with-old: nothing carried in $OLD_DIR"; exit 3; }
echo "with-old:$carried as in $OLD_DIR"
rc=0
timeout "${LAB_TIMEOUT:-800}" npx vitest run --reporter=verbose "$@" || rc=$?
git checkout -- $FILES
exit "$rc"
