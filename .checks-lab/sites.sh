#!/usr/bin/env bash
# bash .checks-lab/sites.sh <name>   builds the site as it stands here and keeps what the build itself made
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
export CI=true GITHUB_ACTIONS=true
built=packages/web/node_modules/.cache/built-for-cases; root=$PWD
# The build makes a small file for each module that a browser case asks for by its address: so the picture scripts have to lie there.
for one in look-1143 look-1143b look-1143c; do cp ".checks-lab/$one.spec.txt" "packages/web/e2e/$one.spec.ts"; done
git log -1 --format='on %H'; echo "changed here: $(git status --short -- packages | wc -l) files"; git status --short -- packages | cut -c1-120 | head -8
if [ ! -e packages/types/dist/index.js ]; then pnpm --filter @omnitwin/types build || exit 1; fi
rm -rf "$built"
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development || exit 1
[ -e "$built/index.html" ] || { echo "no page was built"; exit 1; }
find "$built" -type f | sed "s|^$built/||" | sort | while read -r f; do [ -e "$root/packages/web/public/$f" ] || printf '%s\n' "$f"; done > "/tmp/own-$1.txt"
tar czf "$LAB_OUT/site-$1.tgz" -C "$built" -T "/tmp/own-$1.txt" || exit 1
( cd "$built" && xargs -d '\n' sha256sum < "/tmp/own-$1.txt" ) > "$LAB_OUT/site-$1.sha256"
echo "set aside: $(wc -l < "/tmp/own-$1.txt") files of the build itself out of $(find "$built" -type f | wc -l), $(du -sk "$LAB_OUT/site-$1.tgz" | cut -f1) KB packed"
