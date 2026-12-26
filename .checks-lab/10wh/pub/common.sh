# The sites, and one film. The faces of a page are held back or let go by the little server itself.
declare -A AT HOLD; n=5700
engines() { (cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps "$@" > "$LAB/logs/browsers.log" 2>&1) || { tail -5 "$LAB/logs/browsers.log"; return 1; }; }
serve() { local e b; for e in "$@"; do for b in "${WAYS[@]}"; do for one in a b c; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$b" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$b-$one]=http://localhost:$n; HOLD[$b]=$(basename "$(ls "$LAB/build/$b"/assets/RoomsHomePage-*.js | head -1)"); n=$((n + 1)); done; done; done; sleep 1; }
# film <engine> <way> <a|b|c: its own server> <goes> <width> <more...>
film() { node "$LAB/pub/film-faces.mjs" --engine=$1 --site=${AT[$1-$2-$3]} --name=$2 --goes=$4 --width=$5 --height=844 --hold="${HOLD[$2]}" --out="$LAB/results/faces" "${@:6}" 2>&1; }
