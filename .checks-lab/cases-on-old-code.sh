#!/usr/bin/env bash
# On the code before this change (on-old-code.sh): the changed test files that should pass there too, because they hold
# what must not change (holds-on-old-code.txt), and one check that the layout summary panel this change takes out was
# not drawn by the planner on any size of screen (panel-never-drawn.txt).
set -uo pipefail
cd packages/web || exit 1
files=()
while IFS= read -r file; do
  [ -n "$file" ] || continue
  mkdir -p "$(dirname "$file")" && git show "$LAB_CHANGE:packages/web/$file" > "$file" || exit 1
  files+=("$file")
done < "$LAB_FILES/holds-on-old-code.txt"
panel=src/components/editor/cockpit/__tests__/panel-never-drawn.test.tsx
cp "$LAB_FILES/panel-never-drawn.txt" "$panel" || exit 1
log="$LAB_OUT/cases-on-old-code-vitest.log"
node node_modules/vitest/vitest.mjs run "${files[@]}" "$panel" 2>&1 | tee "$log"; status=${PIPESTATUS[0]}
rm "$panel"
sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^ +(Test Files|Tests|FAIL) ' | sed 's/^ */  on the code before: /' | cut -c1-240 | head -n 12 >> "$LAB_OUT/results-4.txt"
exit "$status"
