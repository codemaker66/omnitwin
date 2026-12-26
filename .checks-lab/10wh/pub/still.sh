# The trials built side by side: as it is, the old photograph taken away later, the first screen left on top, and that for longer.
WAYS=(asis late top toplate)
browsers_in() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
trials() {
  local w; for w in late top toplate; do timed second_tree $w $w.patch || return 1; done
  (timed site_build asis) & local a=$!; TENX_TREE="$TREES/late" timed site_build late || return 1; wait $a || return 1
  (TENX_TREE="$TREES/top" timed site_build top) & a=$!; TENX_TREE="$TREES/toplate" timed site_build toplate || return 1; wait $a
}
declare -A AT; n=5700
up() { local e w; for e in "$@"; do for w in "${WAYS[@]}"; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$w" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$w]=http://localhost:$n; n=$((n + 1)); done; done; sleep 1; }
# film <engine> <way> <round> ...
film() { node "$LAB/pub/film.mjs" --engine=$1 --site=${AT[$1-$2]} --out="$LAB/results/film-$1" --name=$2-$3 "${@:4}" 2>&1; }
tally() { local w; for w in "${WAYS[@]}"; do node -e 'const fs=require("fs"),[w,e,d]=process.argv.slice(1);let all=0,frames=0;const bad=[];for(const f of fs.existsSync(d)?fs.readdirSync(d):[])if(f.startsWith(w+"-")&&f.endsWith(".json")){all++;const j=JSON.parse(fs.readFileSync(d+"/"+f));if(j.bad.length){bad.push(f);frames+=j.bad.length}}console.log("STILL "+e+" "+w+": "+bad.length+" of "+all+" take-overs with a frame that differs, "+frames+" such frames")' $w $1 "$LAB/results/film-$1"; done; rm -rf "$LAB/results/film-$1/films"; }
began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
