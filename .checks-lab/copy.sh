#!/usr/bin/env bash
# copy.sh <folder> <web|api> : a copy of the repository in which the package and the shared types may be changed; all else is linked. The old test files are put beside today's.
set -uo pipefail
copy=$1; PKG=$2; HERE=$PWD/.checks-lab; mkdir -p "$copy/packages"
for one in $(ls -A); do case $one in packages|.git|lab-out) ;; *) ln -s "$PWD/$one" "$copy/$one" ;; esac; done
for path in packages/*/; do pack=$(basename "$path")
  case $pack in
    "$PKG"|types)
      mkdir -p "$copy/packages/$pack"; tar -C "packages/$pack" --exclude=./node_modules --exclude=./dist --exclude=./public -cf - . | tar -C "$copy/packages/$pack" -xf -
      for one in node_modules dist public; do [ -e "packages/$pack/$one" ] && ln -s "$PWD/packages/$pack/$one" "$copy/packages/$pack/$one"; done ;;
    *) ln -s "$PWD/packages/$pack" "$copy/packages/$pack" ;;
  esac
done
cp "$HERE/vitest.$PKG.ts" "$copy/packages/$PKG/vitest.asked.config.ts"
node "$HERE/old.mjs" "$copy" "$PKG"
