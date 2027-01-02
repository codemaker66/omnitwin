#!/usr/bin/env bash
# asked-pg-lane.sh <lane> : one lane of asked-pg.sh. Its PostgreSQL answers at 55477; the suites that ask for 55476 reach the same one.
set -uo pipefail
n=$1; HERE=$PWD/.checks-lab; OUT=${LAB_OUT:?}/now-pg; copy=${RUNNER_TEMP:-/tmp}/copies-pg/$n; mkdir -p "$copy/packages"
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
while IFS= read -r line; do export "${line?}"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+_TEST_DATABASE_URL: postgresql://postgres:postgres@127\.0\.0\.1:5547[67]/[a-z0-9_]+' .github/workflows/ci.yml | sed 's/: /=/' | sort -u)
echo "lane $n: $(env | grep -cE '^VENVIEWER_') addresses"
for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
for path in packages/*/; do pack=$(basename "$path")
  case $pack in
    api|types)
      mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist -cf - . | tar -C "$copy/packages/$pack" -xf -
      for one in node_modules dist; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
    *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
  esac
done
cp "$HERE/vitest.asked.ts" "$copy/packages/api/vitest.asked.config.ts"
node "$HERE/broken-forward.mjs" 55476 55477 & FORWARD=$!; trap 'kill $FORWARD' EXIT; sleep 1
LAB_ROWS=rows-pg.json LAB_LEVELS=levels-pg.json LAB_COPY=$copy node "$HERE/levels.mjs" now "$OUT" "$n" 4 > "$OUT/lane-$n.log" 2>&1; code=$?
exit $code
