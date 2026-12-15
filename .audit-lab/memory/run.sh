#!/usr/bin/env bash
# Run from packages/api. Takes the piece-note pass as it was before the batched reads from master's commit,
# puts it beside the measuring script in a temporary folder (removed when the step ends), and runs the
# measurement. The numbers go to $LAB_OUT/memory/.
set -u
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
mkdir -p zz-lab-memory "$LAB_OUT/memory"
git fetch --quiet --depth=1 origin "$BEFORE" || { echo "could not fetch the commit before the change"; exit 2; }
# The file sits one folder below packages/api, so its imports of ../db/ become ../src/db/.
git show "$BEFORE:packages/api/src/services/piece-note-retention.ts" | sed 's#"\.\./db/#"../src/db/#g' > zz-lab-memory/before-pass.ts
cp ../../.audit-lab/memory/measure.ts zz-lab-memory/measure.ts
echo "node $(node --version), $(nproc) cores, $(awk '/MemTotal/ {printf "%.1f GB", $2 / 1048576}' /proc/meminfo) of memory"
node --expose-gc --max-old-space-size=8192 --import tsx zz-lab-memory/measure.ts plan
