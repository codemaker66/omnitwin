# The finished code (G), beside the same with both photographs drawn whenever the browser likes (A, the control), and the finished code where the browser must ask for the photograph again and waits 250 ms for the answer (H).
WAYS=(A G H)
browsers_in() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
trials() {
  timed second_tree A A.patch || return 1
  (timed site_build G) & local g=$!; TENX_TREE="$TREES/A" timed site_build A || return 1; wait $g || return 1
  for w in A G; do echo "BUILT $w: $(grep -o '<img class="rooms__heroPoster"[^>]*>' "$LAB/build/$w/index.html" | grep -o 'decoding="[a-z]*"'), its own $(cat "$LAB/build/$w"/assets/RoomsHomePage-*.js | grep -o 'decoding:"[a-z]*"' | sort | uniq -c | tr -s ' \n' ' ')"; done
}
declare -A AT; n=5700
up() { local e w b; for e in "$@"; do for w in "${WAYS[@]}"; do b=$w; [ $w = H ] && b=G; node "$LAB/pub/hold.mjs" --dist="$LAB/build/$b" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n $([ $w = H ] && echo --asks=250) > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$w]=http://localhost:$n; n=$((n + 1)); done; done; sleep 1; }
# film <engine> <way> <round> ...
film() { node "$LAB/pub/film.mjs" --engine=$1 --site=${AT[$1-$2]} --out="$LAB/results/film-$1" --name=$2-$3 "${@:4}" 2>&1; }
tally() { local w s; for s in phone desk; do for w in "${WAYS[@]}"; do node -e 'const fs=require("fs"),[w,e,d,s]=process.argv.slice(1);let all=0;const l=[];for(const f of fs.existsSync(d)?fs.readdirSync(d):[])if(f.startsWith(w+"-")&&f.includes("-"+s+"-")&&f.endsWith(".json")){all++;const j=JSON.parse(fs.readFileSync(d+"/"+f));if(j.bad.length)l.push(j.bad.length)}console.log("ROUND "+e+" "+s+" "+w+": "+l.length+" of "+all+" take-overs with a frame that differs; frames in each: "+(l.sort((a,b)=>a-b).join(" ")||"-"))' $w $1 "$LAB/results/film-$1" $s; done; done; rm -rf "$LAB/results/film-$1/films"; }
began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
