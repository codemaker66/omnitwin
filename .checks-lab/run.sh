#!/usr/bin/env bash
# One part of the reviewer's own planted mistakes: some copies of this checkout side by side, each with groups of its own.
# A part with a database runs in the project's own lanes (.github/scripts/lanes.mjs), each with a PostgreSQL to itself.
set -uo pipefail
PART=$1; export LAB_ROOT=$PWD LAB_HERE=$PWD/.checks-lab; OUT=$PWD/lab-out; STARTED=$(date +%s); mkdir -p "$OUT"
TEMP=${RUNNER_TEMP:-/tmp}; export LAB_COPIES=$TEMP/copies; mkdir -p "$LAB_COPIES"
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
ask() { node -p "const p = JSON.parse(require('fs').readFileSync('.checks-lab/shares.json', 'utf8'))['$PART']; $1"; }
[ -d packages/types/dist ] || pnpm --filter @omnitwin/types build > "$OUT/types.log" 2>&1 || { tail -20 "$OUT/types.log" | sed 's/^/LAB /'; exit 1; }
lanes=$(ask 'p.lanes.length'); port=$(ask 'p.port ?? 0')
for n in $(seq 1 "$lanes"); do
  copy=$LAB_COPIES/$n; mkdir -p "$copy/packages"
  for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
  for path in packages/*/; do pack=$(basename "$path")
    case $pack in
      web|api|types)
        mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist --exclude=./public -cf - . | tar -C "$copy/packages/$pack" -xf -
        for one in node_modules dist public; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
      *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
    esac
  done
  cp "$LAB_HERE/vitest.web.ts" "$copy/packages/web/vitest.lead.config.ts"; cp "$LAB_HERE/vitest.api.ts" "$copy/packages/api/vitest.lead.config.ts"
  [ -d "$LAB_HERE/extra" ] && cp -r "$LAB_HERE/extra/." "$copy/" # test cases of the reviewer's own, laid beside the others
done
echo "LAB $PART: $lanes copies of $(git rev-parse 'HEAD^{tree}') made after $(minutes) min"
LAB_COPY=$LAB_COPIES/1 node "$LAB_HERE/plant.mjs" dry 2>&1 | sed 's/^/LAB /'
code=0
if [ "$port" = 0 ]; then
  for n in $(seq 1 "$lanes"); do bash "$LAB_HERE/lane.sh" "$PART" "$n" > "$OUT/lane-$n.log" 2>&1 & done
  for job in $(jobs -p); do wait "$job" || code=1; done
else
  for name in $(compgen -e | grep -E '^VENVIEWER_[A-Z0-9_]*DATABASE_URL$'); do unset "$name"; done # the lab may have named databases of its own, at another address
  while IFS== read -r name database; do export "$name=postgresql://postgres:postgres@127.0.0.1:$port/$database"; done < <(ask 'Object.entries(p.databases).map(([a, b]) => `${a}=${b}`).join("\n")')
  export LAB_FRESH=yes # prepare.mjs may make this machine's own databases anew
  image=$(grep -oE '[a-z0-9./-]+/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml | head -1)
  node .github/scripts/lanes.mjs --lanes "$lanes" --job 1/1 --image "$image" --databases-from VENVIEWER_ --port "$port" --minutes 21 --logs "$OUT" -- bash "$LAB_HERE/lane.sh" "$PART" '{lane}' > "$OUT/lanes.txt" 2>&1 || code=1
  grep -E "lanes, each|passed after|FAILED|::error::" "$OUT/lanes.txt" | sed 's/^/LAB /'
fi
for n in $(seq 1 "$lanes"); do echo "LAB == lane $n"; grep -v '^$' "$OUT/lane-$n.log" | cut -c1-330 | sed 's/^/LAB /'; done
echo "LAB $PART ended with $code after $(minutes) min"; exit $code
