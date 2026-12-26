#!/usr/bin/env bash
# Firefox alone, the finished page and the page as it was, over HTTP/2 (as the live site speaks) and over HTTP/1.1 (as behind an office's proxy that opens the line).
# 1. The page's own script, its style sheet, or both are held for five seconds: when is the hall's photograph asked for, when does it stand? 2. A mouse rests on a way in as the page comes, on the real page. 3. A phone's line: words, page and photograph. 4. Safari's engine at a second visit, as a rehearsal.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1; timed second_tree unlit unlit.patch || exit 1
(timed site_build after) & a=$!; (TENX_TREE="$TREES/before" timed site_build before) & b=$!; TENX_TREE="$TREES/unlit" timed site_build unlit || exit 1
wait $a || exit 1; wait $b || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:*.localhost" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null
declare -A AT JS CSS; n=5760
for v in after before unlit; do JS[$v]=$(basename "$(ls "$LAB/build/$v"/assets/RoomsHomePage-*.js | head -1)"); CSS[$v]=$(basename "$(ls "$LAB/build/$v"/assets/RoomsHomePage-*.css | head -1)"); done
one() { "${@:4}" node "$LAB/pub/speak.mjs" --dist="$LAB/build/$1" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$3 --speak=$2 > "$LAB/logs/speak-$3-${4:-out}.log" 2>&1 & }
ways="after:1 after:2 before:1 before:2 unlit:2"
for w in $ways; do AT[$w]=$n; one ${w%:*} ${w#*:} $n; n=$((n + 4)); done; sleep 1
for w in $ways; do echo "SERVED $w: $(curl -sk -o /dev/null -w 'HTTP/%{http_version} %{http_code} %{size_download} bytes' "https://site.localhost:${AT[$w]}/"), page's script ${JS[${w%:*}]}, its sheet ${CSS[${w%:*}]}"; done
# 1
held() { local v=${1%:*}; node "$LAB/pub/held.mjs" --name="$v over HTTP/${1#*:}" --site="https://site.localhost:${AT[$1]}" "--what=$2" "--hold=$3" --goes=6 2>&1; }
for what in "its script" "its style sheet" "both"; do pids=(); for w in after:1 before:1 after:2 before:2; do v=${w%:*}
  case $what in "its script") h=${JS[$v]};; "its style sheet") h=${CSS[$v]};; *) h="${JS[$v]}&${CSS[$v]}";; esac; held $w "$what" "$h" & pids+=($!); done; wait "${pids[@]}"; say "held: $what"; done
# 2
mouse() { node "$LAB/pub/mouse.mjs" --name="$1" --site="https://site.localhost:${AT[$1:2]}" "--hold=${JS[$1]}" --goes=$2 2>&1; }
timed mouse after 6; timed mouse unlit 2
# 3
wire_local || exit 1; for w in after:1 after:2 before:1 before:2; do one ${w%:*} ${w#*:} ${AT[$w]} within lab; done; sleep 2; wire lab $(line_for phone)
timed within lab node "$LAB/pub/ask.mjs" --engine=firefox --goes=5 --line=phone "before-1=https://site.localhost:${AT[before:1]}" "after-1=https://site.localhost:${AT[after:1]}" "before-2=https://site.localhost:${AT[before:2]}" "after-2=https://site.localhost:${AT[after:2]}"
# 4. A rehearsal, no numbers to quote: Safari's engine at its second visit, two goes, for the whole measurement that comes later.
left 660 && timed within lab node "$LAB/pub/ask.mjs" --engine=webkit --goes=2 --line=phone --visits=2 "before=https://site.localhost:${AT[before:2]}" "after=https://site.localhost:${AT[after:2]}"
rm -f "$LAB"/results/built-*.html; du -sh "$LAB/results"; true
