#!/usr/bin/env bash
# Builds the web app at a public commit, or at this checkout (HEAD), into a folder outside the checkout.
#   bash build.sh <commit or HEAD> <folder>
set -eu
if [ "$1" != HEAD ]; then git fetch --quiet --depth=1 origin "$1"; git checkout --quiet FETCH_HEAD -- packages; fi
( cd packages/web && node node_modules/vite/bin/vite.js build --mode budget --outDir "$2" --emptyOutDir )
git checkout --quiet HEAD -- packages
test -f "$2/index.html"
