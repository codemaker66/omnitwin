#!/usr/bin/env bash
# The page takes the first screen's place in Safari's engine, filmed many times in turns: as it is, and with the standing photograph asked to be drawn at once. How often is it missing from a frame? Then Firefox, with the page's script alone held back.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree sync sync.patch || exit 1
(timed site_build asis) & a=$!
TENX_TREE="$TREES/sync" timed site_build sync || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
n=5700; declare -A AT
for e in webkit webkit2 firefox; do for v in asis sync; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$v]=http://localhost:$n; n=$((n + 1)); done; done; sleep 1
film() { node "$LAB/pub/film.mjs" --engine=$1 --site=${AT[$2-$3]} --out="$LAB/results/film-$2" --name=$3-$4 "${@:5}" 2>&1; }
script=$(basename "$(ls "$LAB"/build/asis/assets/RoomsHomePage-*.js | head -1)")
pids=(); for v in asis sync; do film firefox firefox $v 0 "--hold=$script" --fonts=free --goes=5 & pids+=($!); done; wait "${pids[@]}"; say "Firefox"
for r in 1 2 3 4 5 6 7 8; do left 900 || break
  pids=(); for v in asis sync; do film webkit webkit $v $r --sizes=phone --kinds=taken --goes=12 & pids+=($!); [ $r -gt 2 ] && { film webkit webkit2 $v $r-b --sizes=phone --kinds=taken --goes=12 & pids+=($!); }; done; wait "${pids[@]}"; say "round $r"
done
for v in asis sync; do node -e 'const fs=require("fs"),[v,...dirs]=process.argv.slice(1);let all=0;const bad=[];for(const d of dirs)for(const f of fs.existsSync(d)?fs.readdirSync(d):[])if(f.startsWith(v+"-")&&f.includes("webkit")&&f.endsWith(".json")){all++;const j=JSON.parse(fs.readFileSync(d+"/"+f));if(j.bad.length)bad.push(f+" "+j.bad.join(", "))}console.log("BLINK "+v+": "+bad.length+" of "+all+" take-overs with a frame that differs");for(const b of bad)console.log("   "+b)' $v "$LAB/results/film-webkit" "$LAB/results/film-webkit2"; done
rm -rf "$LAB"/results/film-*/films; du -sh "$LAB/results"; true
