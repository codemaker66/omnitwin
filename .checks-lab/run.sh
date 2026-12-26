#!/usr/bin/env bash
# T-1080: what the browser does between a press and the Day Board or a sheet, on a processor slowed four times. The app is built readable, so that the
# profile names its functions; the times themselves are not to be compared with those of the real build.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; cd "$WEB"
python3 "$LAB/patch.py" || exit 1
for kind in readable small; do
  VITE_CLERK_PUBLISHABLE_KEY="pk_live_""localbuildcheck" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 pnpm exec vite build $([ $kind = readable ] && echo "--minify false") --outDir "$ROOT/dist-$kind" > "$OUT/build-$kind.log" 2>&1; echo "LAB build $kind: $?"
  mkdir -p "$OUT/$kind"
  timeout 420 node scripts/page-moves/measure.mjs --dist "$ROOT/dist-$kind" --profile phone --moves "desk>dayboard,sheet>dayboard,dayboard>sheet,about>rooms" --runs 3 --settle 1500 --out "$OUT/$kind" 2>&1 | sed 's/^/LAB /' | cut -c1-300
done
du -sh "$OUT" | sed 's/^/LAB /'
