#!/usr/bin/env bash
# One lane of a part: its own copy, its own groups.
set -uo pipefail
export LAB_COPY=$LAB_COPIES/$2
mapfile -t groups < <(node -p "JSON.parse(require('fs').readFileSync('$LAB_HERE/shares.json', 'utf8'))['$1'].lanes[$2 - 1].join('\n')")
exec node "$LAB_HERE/plant.mjs" "${groups[@]}"
