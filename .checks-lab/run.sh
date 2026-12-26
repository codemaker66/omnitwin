#!/usr/bin/env bash
# T-1080: what makes a page's timers, answers and code wait for as long as a finger is down.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; cd "$WEB"
VITE_CLERK_PUBLISHABLE_KEY="pk_live_""localbuildcheck" VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 pnpm exec vite build --outDir "$ROOT/dist-lab" > "$OUT/build.log" 2>&1 || { tail -20 "$OUT/build.log" | sed 's/^/LAB /'; exit 1; }
cp "$LAB/press.mjs" scripts/page-moves/press.tmp.mjs
timeout 900 node scripts/page-moves/press.tmp.mjs "$ROOT/dist-lab" "$OUT/traces" "$WEB/public" 2>&1 | cut -c1-900; echo "LAB exit ${PIPESTATUS[0]}"
gzip -9 "$OUT"/traces/*.json; ls -la "$OUT/traces" | sed 's/^/LAB /'
