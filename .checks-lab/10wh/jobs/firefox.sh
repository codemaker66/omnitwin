#!/usr/bin/env bash
# Is it the page or the film? Firefox at a phone's size: the finished page, the page of today, and two bare pages without one line of the site that swap a block for its equal. And two of them in a wide window.
source "$(dirname "$0")/../lab.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build G) & g=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1; wait $g || exit 1
wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
node "$LAB/pub/bare.mjs" "$LAB/build/bare" && node "$LAB/pub/bare.mjs" "$LAB/build/baremore" more || exit 1
declare -A AT HOLD; n=5700
for b in G before bare baremore; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$b" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$b]=http://localhost:$n; HOLD[$b]=$(basename "$(ls "$LAB/build/$b"/assets/RoomsHomePage-*.js | head -1)"); n=$((n + 1)); done; sleep 1
for b in G before bare baremore; do echo "SERVED $b: ${HOLD[$b]}, $(curl -s "${AT[$b]}/" | wc -c) bytes, picture $(curl -s -o /dev/null -w '%{http_code} %{size_download}' "${AT[$b]}/images/venue/ladder/grand-hall-room-768.webp")"; done
film() { node "$LAB/pub/film-ff.mjs" --site=${AT[$1]} --name=$1 --kind=$([ $1 = before ] && echo today || echo screen) --width=$2 --height=844 --goes=$3 --hold="${HOLD[$1]}" --out="$LAB/results/ff" 2>&1; }
# Always three at a time, so that every film has the same company.
for r in "G:390 before:390 bare:390" "baremore:390 G:1024 bare:1024"; do pids=(); for one in $r; do film ${one%:*} ${one#*:} 12 & pids+=($!); done; wait "${pids[@]}"; say "filmed: $r"; done
node -e 'const fs=require("fs"),d=process.argv[1],by={};for(const f of fs.readdirSync(d).filter((f)=>f.endsWith(".json"))){const j=JSON.parse(fs.readFileSync(d+"/"+f)),k=f.split("-").slice(0,2).join(" "),t=j.change+j.shift;(by[k]??=[]).push({early:j.odd.filter(([a])=>a<t-60).length,change:j.odd.filter(([a])=>a>=t-60&&a<=t+600).length,late:j.odd.filter(([a])=>a>t+600).length,nameless:j.nameless.length})}for(const[k,l]of Object.entries(by))console.log("FFS | "+k+": "+l.length+" films; an empty patch in a frame, once the page stands: before the change "+l.filter((x)=>x.early).length+", in the change "+l.filter((x)=>x.change).length+", later "+l.filter((x)=>x.late).length+"; the name missing from a drawn frame in "+l.filter((x)=>x.nameless).length)' "$LAB/results/ff"
rm -rf "$LAB"/results/ff/films-*; du -sh "$LAB/results"; true
