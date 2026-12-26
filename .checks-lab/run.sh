#!/usr/bin/env bash
# Does the breathing word of the About page make the next page later on a phone? The same commit built twice, with the word moving ("before") and
# standing still ("after"), timed turn about on one machine.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
cd "$WEB"
build() {
  VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true VITE_API_URL=https://api.localhost:48444 \
    pnpm exec vite build --outDir "$ROOT/lab-dist/$1" --emptyOutDir > "$OUT/build-$1.log" 2>&1
  echo "LAB built $1: $(ls "$ROOT/lab-dist/$1/assets" 2>/dev/null | wc -l) files, the word moves in $(grep -l 'fr-breathe 3\.4s\|3\.4s[^;}]*fr-breathe' "$ROOT/lab-dist/$1"/assets/*.css 2>/dev/null | wc -l) sheet(s), after $(minutes) min"
}
build before
sed -i 's/^  animation: fr-breathe 3\.4s ease-in-out infinite alternate;$//' src/pages/fresh/fresh.css; git diff --stat | sed 's/^/LAB still: /'
build after
for round in 1 2 3; do for b in $([ $round = 2 ] && echo after before || echo before after); do
  [ "$(minutes)" -lt 20 ] || { echo "LAB no time left for round $round $b"; continue; }
  timeout 420 node scripts/page-moves/measure.mjs --dist "$ROOT/lab-dist/$b" --profile phone --moves "about>rooms,about>login" --runs 6 --settle 1500 --out "$OUT/moves/phone-1500/$b-$round" >> "$OUT/moves-$b.log" 2>&1
  echo "LAB round $round $b: exit $? after $(minutes) min"
done; done
# table.mjs wants one folder for each side.
for b in before after; do mkdir -p "$OUT/table/phone/$b"; for r in 1 2 3; do for f in "$OUT/moves/phone-1500/$b-$r"/*.json; do [ -f "$f" ] && cp "$f" "$OUT/table/phone/$b/$r-$(basename "$f")"; done; done; done
node "$LAB/table.mjs" "$OUT/table" | sed 's/^/LAB /'
rm -rf "$ROOT/lab-dist"; echo "LAB done after $(minutes) min"
