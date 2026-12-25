#!/usr/bin/env bash
# From the press of Send to the plan's picture and to the form: the old arrangement (development server, the browser's own
# renderer) and #795's (built app, the system's OpenGL), with an empty driver store and with a filled one, alone, after other
# cases in the same browser, and on a busy machine. One machine, turn about.
set -uo pipefail
ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s)
since() { echo $(( $(date +%s) - STARTED )); }
node "$LAB/patch.mjs" || exit 1
(cd "$WEB" && pnpm exec vite build --config e2e/vite.built.config.ts --mode development) > "$OUT/build.log" 2>&1 || { tail -30 "$OUT/build.log" | sed 's/^/LAB /'; exit 1; }
echo "LAB machine: $(nproc) cores, $(lscpu | sed -n 's/^Model name: *//p'), load $(cut -d' ' -f1-3 /proc/loadavg); built after $(since) s"
STORES="$HOME/.cache/mesa_shader_cache $HOME/.cache/mesa_shader_cache_db"
store() { local n=0 s; for s in $STORES; do [ -d "$s" ] && n=$((n + $(find "$s" -type f | wc -l))); done; echo "$n files $(du -sck $STORES 2>/dev/null | tail -1 | cut -f1) kB"; }
PHONE="a signed-out visitor places and saves a table through touch"; DESK="Send to Events Team button opens the guest enquiry form"
# one <name> <built|dev> <clear|keep> <pattern> <file>
one() {
  local name=$1 way=$2 store=$3 pattern=$4 file=$5 log code before
  [ "$store" = clear ] && rm -rf $STORES
  before=$(store); log="$OUT/$name-$(since).log"
  if [ "$way" = built ]; then export E2E_WEB_SERVER=built; else unset E2E_WEB_SERVER; fi
  (cd "$WEB" && CI=1 E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test "e2e/$file" -g "$pattern" --retries 0 --timeout 120000 --update-snapshots=none --reporter line) > "$log" 2>&1; code=$?
  grep -a '^SENDLAB' "$log" | sed "s/^SENDLAB/LAB $name/"
  [ $code = 0 ] || { echo "LAB $name RED $code"; sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | grep -aE 'Error|Expected|Received|Timeout|waiting' | head -8 | sed 's/^/LAB    /'; }
  echo "LAB   store before: $before, after: $(store); $(since) s"
}
for n in 1 2 3; do
  one new-empty built clear "$PHONE" editor-mobile-shell.spec.ts
  one new-filled built keep "$PHONE" editor-mobile-shell.spec.ts
  one old dev keep "$PHONE" editor-mobile-shell.spec.ts
done
for n in 1 2; do
  one new-after-others built clear "phone (320|375|390|430) uses|$PHONE" editor-mobile-shell.spec.ts
  one new-empty-desk built clear "$DESK" public-config-flow.spec.ts
  one new-filled-desk built keep "$DESK" public-config-flow.spec.ts
  one old-desk dev keep "$DESK" public-config-flow.spec.ts
done
for n in 1 2; do [ "$(since)" -lt 900 ] || break
  one new-empty built clear "$PHONE" editor-mobile-shell.spec.ts
  one new-filled built keep "$PHONE" editor-mobile-shell.spec.ts
  one old dev keep "$PHONE" editor-mobile-shell.spec.ts
done
# A machine with half its cores taken by something else.
for c in 1 2; do (while :; do :; done) & busy="${busy:-} $!"; done
for n in 1 2; do [ "$(since)" -lt 1050 ] || break
  one busy-new-empty built clear "$PHONE" editor-mobile-shell.spec.ts
  one busy-old dev keep "$PHONE" editor-mobile-shell.spec.ts
done
kill $busy 2>/dev/null
echo "LAB done after $(since) s"
