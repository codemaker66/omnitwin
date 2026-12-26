# Three ways built side by side: A as it is; E both photographs drawn with the words (decoding="sync") and the old screen simply goes; F the same two attributes, the rest as it is.
WAYS=(A E F)
browsers_in() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
trials() {
  local w; for w in E F; do timed second_tree $w $w.patch || return 1; done
  (timed site_build A) & local a=$!; TENX_TREE="$TREES/E" timed site_build E || return 1; wait $a || return 1
  TENX_TREE="$TREES/F" timed site_build F || return 1
  for w in A E F; do echo "BUILT $w: $(grep -o '<img class="rooms__heroPoster"[^>]*>' "$LAB/build/$w/index.html" | grep -o 'decoding="[a-z]*"'), its own $(cat "$LAB/build/$w"/assets/RoomsHomePage-*.js | grep -o 'decoding:"[a-z]*"' | sort | uniq -c | tr -s ' \n' ' ')"; done
}
declare -A AT; n=5700
up() { local e w; for e in "$@"; do for w in "${WAYS[@]}"; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$w" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$w]=http://localhost:$n; n=$((n + 1)); done; done; sleep 1; }
# film <engine> <way> <round> ...
film() { node "$LAB/pub/film.mjs" --engine=$1 --site=${AT[$1-$2]} --out="$LAB/results/film-$1" --name=$2-$3 "${@:4}" 2>&1; }
tally() { local w s; for s in phone desk; do for w in "${WAYS[@]}"; do node -e 'const fs=require("fs"),[w,e,d,s]=process.argv.slice(1);let all=0;const l=[];for(const f of fs.existsSync(d)?fs.readdirSync(d):[])if(f.startsWith(w+"-")&&f.includes("-"+s+"-")&&f.endsWith(".json")){all++;const j=JSON.parse(fs.readFileSync(d+"/"+f));if(j.bad.length)l.push(j.bad.length)}console.log("ROUND "+e+" "+s+" "+w+": "+l.length+" of "+all+" take-overs with a frame that differs; frames in each: "+(l.sort((a,b)=>a-b).join(" ")||"-"))' $w $1 "$LAB/results/film-$1" $s; done; done; rm -rf "$LAB/results/film-$1/films"; }
began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
