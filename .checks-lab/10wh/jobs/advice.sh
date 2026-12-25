#!/usr/bin/env bash
# The price desk's advice, the rota's week and the event sheet: today's code against the changed code, on one machine.
source "$(dirname "$0")/../lab.sh"
T="$LAB/tools"; nproc; free -m | sed -n 2p; node --version
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
timed fill tenx_huge 1.0 || exit 1
for one in "tenx_small tenx_now" "tenx_busy tenx_hall"; do set -- $one; createdb -T "$1" "$2" && psql -q -X -d "$2" -f "$LAB/sql/hall.sql" && psql -q -X -d "$2" -c "VACUUM ANALYZE" || exit 1; done
cd "$GITHUB_WORKSPACE" || exit 1
built() { pnpm --filter @omnitwin/reconstruction-foundry build && pnpm --filter @omnitwin/reconstruction-foundry-cli build && pnpm --filter @omnitwin/api build && pnpm --filter @omnitwin/api --prod deploy /tmp/app; }
timed built > "$LAB/logs/build.log" 2>&1 || { tail -30 "$LAB/logs/build.log"; exit 1; }
variant() { # variant <name>: the patch of that name on top of today's code, built, in a copy of the finished server
  git apply --whitespace=nowarn "$LAB/patches/$1.patch" && pnpm --filter @omnitwin/types build && pnpm --filter @omnitwin/api build || return 1
  cp -a /tmp/app "/tmp/$1" && rm -rf "/tmp/$1/dist" && cp -a packages/api/dist "/tmp/$1/dist" && local types; types=$(readlink -f "/tmp/$1/node_modules/@omnitwin/types")
  case "$types" in /tmp/"$1"/*) ;; *) echo "the packages of $1 are not its own: $types"; return 1;; esac
  cp -a packages/types/dist/. "$types/dist/"; grep -c venueOffsetMs "/tmp/$1/dist/services/pricing-advice.js" "$types/dist/staff-rota-checks.js"
}
timed variant small > "$LAB/logs/small.log" 2>&1 || { tail -30 "$LAB/logs/small.log"; exit 1; }; tail -2 "$LAB/logs/small.log"
git apply -R --whitespace=nowarn "$LAB/patches/small.patch" || exit 1
timed variant after > "$LAB/logs/after.log" 2>&1 || { tail -30 "$LAB/logs/after.log"; exit 1; }; tail -2 "$LAB/logs/after.log"
declare -A UP=()
up() { # up <folder of the server> <db> <port> [more]
  local app=$1 db=$2 port=$3; shift 3
  (cd "$app" && exec node --conditions=omnitwin-dist --expose-gc "$T/api.mjs" --root="$app" --db="$db" --port="$port" --out="$LAB/results/prof" --sentry --log "$@") > "$LAB/logs/api-$port.log" 2>&1 & UP[$port]=$!
  for _ in $(seq 1 120); do grep -q '"ready":true' "$LAB/logs/api-$port.log" && return 0; sleep 0.25; done; tail -20 "$LAB/logs/api-$port.log"; return 1
}
down() { kill -TERM "${UP[$1]}" 2>/dev/null; wait "${UP[$1]}" 2>/dev/null; true; }
export TENX_NEED=/tmp/app
port=3630
say "the price desk's advice: tenx_now = today's size with the hall's own 24 rates; tenx_hall = a busy book, 24 rates, accepted quotes made from them; tenx_busy = 200 rates; tenx_huge = 200 rates and ten years"
for round in 1 2; do for which in app small after; do for db in tenx_now tenx_hall tenx_busy tenx_huge; do
  port=$((port + 1)); more=""; [ $round = 1 ] && [ $which != small ] && more="--prof"; [ $round = 2 ] && [ $db = tenx_huge ] && continue
  up /tmp/$which $db $port && timeout 100 node "$T/advice.mjs" --port=$port --db=$db --label=$which-$round --n=12 $more; down $port
done; done; done
node "$T/prof.mjs" "$LAB"/results/prof/tenx_hall-*.cpuprofile "$LAB"/results/prof/tenx_busy-*.cpuprofile 16
say "the rota's week, today and with the kept clock"
for which in app after app after; do for db in tenx_busy tenx_huge; do port=$((port + 1)); up /tmp/$which $db $port && node "$T/cost.mjs" --port=$port --db=$db --label=rota-$which-$db-$port --n=20 "--only=rota" --prof=rota | grep rota; down $port; done; done
node "$T/prof.mjs" "$LAB"/results/prof/rota-*huge*.cpuprofile 10
say "the event sheet of a layout of 250 pieces that nobody has approved yet, today and with the font files kept open"
for fonts in none kept none kept; do port=$((port + 1)); more=""; [ $fonts = kept ] && more="--fonts=kept"
  up /tmp/app tenx_busy $port $more; echo "fonts: $fonts"
  node "$T/cost.mjs" --port=$port --db=tenx_busy --label=sheet-$fonts-$port --n=20 "--only=event sheet|changeover|plan PDF" "--prof=event sheet PDF|event sheet, short"
  timed timeout 120 node "$T/burst.mjs" --port=$port --db=tenx_busy --label=sheet-$fonts-$port --people=20 "--only=event sheet as a PDF"
  echo "memory: $(curl -s "http://127.0.0.1:$((port + 3000))/gc")"; down $port
done
node "$T/prof.mjs" "$LAB"/results/prof/sheet-*event-sheet-PDF*.cpuprofile 14
say "the same advice, word for word: made-up venues, built code against built code"
D=dist/services/pricing-advice.js; cd "$LAB/advice" || exit 1
for seed in 11 12 13 14; do timeout 200 node --conditions=omnitwin-dist fuzz.mts 1500 $seed /tmp/app/$D /tmp/after/$D & done; wait
for seed in 21 22; do timeout 100 node --conditions=omnitwin-dist fuzz.mts 500 $seed /tmp/app/$D /tmp/small/$D & done
for part in 0 1; do timeout 200 node clock-check.mts all $part 2 & done; wait
say "the project's own tests and rules on the changed code"
cd "$GITHUB_WORKSPACE/packages/api" && pnpm exec vitest run src/__tests__/pricing-advice.test.ts src/__tests__/pricing-desk-routes.test.ts 2>&1 | tail -12
pnpm exec eslint src/services/pricing-advice.ts && echo "eslint api: clean"
cd ../types && pnpm exec vitest run src/__tests__/staff-rota-checks.test.ts src/__tests__/staff-rota.test.ts 2>&1 | tail -12; pnpm exec eslint src/venue-clock.ts src/staff-rota-checks.ts && echo "eslint types: clean"
rm -f "$LAB"/results/prof/*app-tenx_busy*; du -sh "$LAB/results"; true
