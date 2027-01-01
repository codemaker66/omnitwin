#!/usr/bin/env bash
# The mistakes of rows.json in four copies of the web app side by side.   bash asked.sh <before|now>
set -uo pipefail
STATE=$1; HERE=$PWD/.checks-lab; STARTED=$(date +%s); OUT=${LAB_OUT:?}/$STATE; COPIES=${RUNNER_TEMP:-/tmp}/copies-$STATE; mkdir -p "$OUT" "$COPIES"
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log"; exit 1; }
lanes=$(node -p "JSON.parse(require('fs').readFileSync('$HERE/shares.json', 'utf8')).length")
for n in $(seq 1 "$lanes"); do
  copy=$COPIES/$n; mkdir -p "$copy/packages"
  for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
  for path in packages/*/; do pack=$(basename "$path")
    case $pack in
      web|types)
        mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist --exclude=./public -cf - . | tar -C "$copy/packages/$pack" -xf -
        for one in node_modules dist public; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
      *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
    esac
  done
  cp "$HERE/vitest.asked.ts" "$copy/packages/web/vitest.asked.config.ts"
done
echo "$STATE: $lanes copies after $(( $(date +%s) - STARTED )) s; $(git status --porcelain -- packages | wc -l) files under packages are not this commit's own"
code=0
for n in $(seq 1 "$lanes"); do
  mapfile -t groups < <(node -p "JSON.parse(require('fs').readFileSync('$HERE/shares.json', 'utf8'))[$n - 1].join('\n')")
  LAB_COPY=$COPIES/$n node "$HERE/asked.mjs" "$STATE" "$OUT" "${groups[@]}" > "$OUT/lane-$n.log" 2>&1 &
done
for job in $(jobs -p); do wait "$job" || code=1; done
for n in $(seq 1 "$lanes"); do echo "== lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-330; done
rm -rf "$COPIES"
echo "$STATE ended with $code after $(( $(date +%s) - STARTED )) s"; exit $code
