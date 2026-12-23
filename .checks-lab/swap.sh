#!/usr/bin/env bash
# Runs a command with the changed source files as the public commit has them, then puts them back from a copy.
set -u
BASE=270033cb5e9dec3a5d7124c766c1db022f5ce437
FILES="packages/web/src/components/editor/EventDetailsPanel.tsx packages/web/src/components/editor/EventDetailsFieldNotes.tsx packages/web/src/components/editor/EventDetailsTimeField.tsx"
git fetch --quiet --depth 1 origin "$BASE" || exit 97
KEEP=$(mktemp -d)
for f in $FILES; do mkdir -p "$KEEP/$(dirname "$f")"; cp "$f" "$KEEP/$f" && git show "$BASE:$f" > "$f" || exit 97; done
git diff --stat -- packages
"$@"; s=$?
for f in $FILES; do cp "$KEEP/$f" "$f"; done
exit $s
