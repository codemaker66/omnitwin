#!/usr/bin/env bash
# Builds the tour of master and the finished change, with the notes of when a view stands on stage, and hands both sites and the few pictures of a walk of two steps back as its result. Nothing is measured here.
source "$(dirname "$0")/../lab.sh"
WEB="$TENX_TREE/packages/web"; BASE_COMMIT=$(cat "$LAB/base.txt")
sed -i 's|VITE_API_URL: "https://api.localhost:5612"|VITE_API_URL: "https://api.localhost:5612", VITE_TWIN_ASSET_BASE: "https://twin.venviewer.com"|' "$LAB/bench/build-site.mjs"
git -C "$TENX_TREE" fetch -q --depth=1 origin "$BASE_COMMIT"
for v in before after; do
  rm -rf "$WEB/src/twin"; [ $v = before ] && from="$BASE_COMMIT" || from=HEAD; git -C "$TENX_TREE" archive "$from" packages/web/src/twin | tar -x -C "$TENX_TREE"
  node "$LAB/variant.mjs" "$WEB" probe && node "$LAB/variant.mjs" "$WEB" marks || exit 1
  timed site_build "$v" > "$LAB/logs/build-$v.log" 2>&1 || { tail -20 "$LAB/logs/build-$v.log"; exit 1; }
  find "$LAB/build/$v" -name "*.map" -delete; mkdir -p "$LAB/results/$v"; tar -cf "$LAB/results/$v/site.tar" -C "$LAB/build/$v" .
  say "$v from ${from:0:11}: $(find "$LAB/build/$v" -type f | wc -l) files, $(du -sm "$LAB/build/$v" | cut -f1) MB"
done
timed node "$LAB/pictures.mjs" "$LAB/results/pictures" 2 || exit 1
du -sm "$LAB/results"/*
