# The steps both jobs share: a database with this part's made-up plans, the site with source maps, a browser.
begin() {
  nproc; free -m | sed -n 2p
  timed db_up || exit 1
  timed small || exit 1
  createdb -T tenx_small tenx_planner && node "$HERE/../seed.mjs" > "$LAB/seed.sql" && psql -q -X -d tenx_planner -v ON_ERROR_STOP=1 -f "$LAB/seed.sql" || exit 1
  timed chromium_in || exit 1
  maps base "$TENX_TREE" || exit 1
  stack tenx_planner 3630 --web=https://site.localhost:5700 || exit 1
  up base "$TENX_TREE" 5700 3630 || exit 1
}
# maps <name> <tree>: the site of that tree with its source maps kept.
maps() { (cd "$2/packages/web" && timed node "$HERE/../build-maps.mjs" --out="$LAB/build/$1"); }
up() { TENX_TREE="$2" site "$1" "$3" "$4" 0; }
bench() { timed timeout "${LIMIT:-600}" node "$HERE/../bench.mjs" --site=https://site.localhost:5700 --db=tenx_planner "$@"; }
LEFT() { echo $(( ${UNTIL:-1200} - SECONDS )); }
