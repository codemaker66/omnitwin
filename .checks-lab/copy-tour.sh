#!/usr/bin/env bash
# copy-tour.sh <folder> <now|then> : a copy of the repository in which the web app and the shared types may be changed; all else is linked.
# "then" has the files of this change as they were before it, the code and its tests.
set -uo pipefail
copy=$1; HERE=$PWD/.checks-lab; mkdir -p "$copy/packages"
for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
for path in packages/*/; do pack=$(basename "$path")
  case $pack in
    web|types)
      mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist --exclude=./public -cf - . | tar -C "$copy/packages/$pack" -xf -
      for one in node_modules dist public; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
    *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
  esac
done
cp "$HERE/vitest.web.ts" "$copy/packages/web/vitest.asked.config.ts"
if [ "$2" = then ]; then node "$HERE/then.mjs" "$copy"; fi
